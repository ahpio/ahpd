import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { constants } from 'node:os';
import { TEST_RUN_LABEL } from '../packages/computer/src/testrun.ts';

/*
 * What a test run started, stopped when the run ends.
 *
 * A run names itself in `AHPD_TEST_RUN`, and every process it starts inherits
 * the name, a detached one and one whose parent has exited among them. Every
 * container and volume ahpd makes while the name is set carries the label
 * `ahpd.test-run=<name>` - `packages/computer/src/testrun.ts`. So what the run
 * left is found by its own name and nothing else: another run on the same
 * machine, or a person's own containers, carry another name or none.
 *
 * A thing that cannot be stopped or removed is one line, never a throw: every
 * test has passed or failed by the time this runs.
 */

/** The variable a test run is named by. */
export const TEST_RUN = 'AHPD_TEST_RUN';

/** A process carrying the run's name: its pid, its parent's, and its group where the platform has one. */
interface Carrier {
  pid: number;
  ppid: number;
  pgid?: number;
}

/** How long one command of the cleanup may take. */
const COMMAND_MS = 60_000;

/** How long the processes are given to go after they are stopped. */
const GONE_MS = 5_000;

/**
 * This process's environment without the run's name, for the commands the
 * cleanup runs itself: a `ps` or a `docker` carrying the name would be found
 * among the run's processes.
 */
const quiet = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  delete env[TEST_RUN];
  return env;
};

/** One command of the cleanup's own, run to its end. */
const command = (program: string, args: string[]) => spawnSync(program, args, {
  env: quiet(),
  encoding: 'utf8',
  timeout: COMMAND_MS,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
  maxBuffer: 64 * 1024 * 1024,
});

/** What a command that failed said, in one line. */
const failure = (ran: ReturnType<typeof command>): string =>
  ran.error?.message ?? (ran.stderr.trim().split(/\r?\n/u)[0] || `exit ${String(ran.status ?? ran.signal ?? 'unknown')}`);

/** Wait `ms` without yielding: the cleanup also runs in an `exit` handler. */
const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** A `/proc/<pid>/stat` line's parent and group, read after the command name, which may hold spaces. */
const statOf = (pid: string): { ppid: number; pgid: number } => {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  const [, ppid, pgid] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return { ppid: Number(ppid), pgid: Number(pgid) };
};

/** On Linux: every process whose environment holds the run's name, from `/proc`. */
const onLinux = (run: string): { carriers: Carrier[]; group: number } => {
  const wanted = `${TEST_RUN}=${run}`;
  const carriers = readdirSync('/proc').filter((one) => /^\d+$/u.test(one)).flatMap((pid) => {
    try {
      if (!readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(wanted)) return [];
      return [{ pid: Number(pid), ...statOf(pid) }];
    }
    // Gone since the listing, or another user's.
    catch { return []; }
  });
  return { carriers, group: statOf('self').pgid };
};

/**
 * On macOS: every process whose environment holds the run's name, from `ps`.
 *
 * `-E` prints each process's environment after its command, as it was when
 * the process started, which is when it was given the name.
 */
const onMac = (run: string): { carriers: Carrier[]; group: number } => {
  const wanted = `${TEST_RUN}=${run}`;
  const listed = command('ps', ['-A', '-E', '-ww', '-o', 'pid=,ppid=,pgid=,command=']);
  if (listed.status !== 0) throw new Error(`ps: ${failure(listed)}`);
  let group = 0;
  const carriers = listed.stdout.split('\n').flatMap((line) => {
    const row = /^\s*(\d+)\s+(\d+)\s+(\d+)\s(.*)$/u.exec(line);
    if (row === null) return [];
    const [pid, ppid, pgid] = [Number(row[1]), Number(row[2]), Number(row[3])];
    if (pid === process.pid) group = pgid;
    return (row[4] ?? '').split(/\s+/u).includes(wanted) ? [{ pid, ppid, pgid }] : [];
  });
  return { carriers, group };
};

/*
 * On Windows: every process whose environment block holds the run's name.
 *
 * Windows has no `/proc` and no `ps -E`, and no command prints another
 * process's environment. It is in the process's own memory: the PEB names the
 * process parameters (at 0x20 on x64), and those name the environment block
 * (at 0x80) and its size (at 0x3F0). Each process of this user is opened for
 * reading, its block read and split, and the pid printed with its parent's. A
 * 32-bit process keeps another layout and is passed over, as is one that
 * cannot be opened.
 */
const WINDOWS_FIND = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class AhpdTestRun {
  [StructLayout(LayoutKind.Sequential)]
  struct Basic {
    public IntPtr ExitStatus;
    public IntPtr PebBaseAddress;
    public IntPtr AffinityMask;
    public IntPtr BasePriority;
    public IntPtr UniqueProcessId;
    public IntPtr InheritedFromUniqueProcessId;
  }

  [DllImport("ntdll.dll")]
  static extern int NtQueryInformationProcess(IntPtr process, int infoClass, ref Basic info, int size, out int returned);
  [DllImport("kernel32.dll")]
  static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")]
  static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")]
  static extern bool ReadProcessMemory(IntPtr process, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll")]
  static extern bool IsWow64Process(IntPtr process, out bool wow);

  static long Word(IntPtr process, long address) {
    byte[] bytes = new byte[8];
    IntPtr read;
    if (!ReadProcessMemory(process, new IntPtr(address), bytes, new IntPtr(8), out read)) return 0;
    return BitConverter.ToInt64(bytes, 0);
  }

  public static string[] Find(string wanted) {
    List<string> found = new List<string>();
    foreach (Process one in Process.GetProcesses()) {
      // PROCESS_QUERY_INFORMATION | PROCESS_VM_READ
      IntPtr process = OpenProcess(0x0410, false, one.Id);
      if (process == IntPtr.Zero) continue;
      try {
        bool wow;
        if (IsWow64Process(process, out wow) && wow) continue;
        Basic basic = new Basic();
        int returned;
        if (NtQueryInformationProcess(process, 0, ref basic, Marshal.SizeOf(basic), out returned) != 0) continue;
        long parameters = Word(process, basic.PebBaseAddress.ToInt64() + 0x20);
        if (parameters == 0) continue;
        long environment = Word(process, parameters + 0x80);
        long size = Word(process, parameters + 0x3F0);
        if (environment == 0 || size <= 0 || size > 0x1000000) continue;
        byte[] block = new byte[size];
        IntPtr read;
        if (!ReadProcessMemory(process, new IntPtr(environment), block, new IntPtr(size), out read)) continue;
        foreach (string entry in Encoding.Unicode.GetString(block, 0, (int)read.ToInt64()).Split('\\0')) {
          if (entry.Equals(wanted, StringComparison.OrdinalIgnoreCase)) {
            found.Add(one.Id.ToString() + " " + basic.InheritedFromUniqueProcessId.ToInt64().ToString());
            break;
          }
        }
      }
      finally { CloseHandle(process); }
    }
    return found.ToArray();
  }
}
`;

/** On Windows: the processes whose environment block holds the run's name, through PowerShell. */
const onWindows = (run: string): { carriers: Carrier[] } => {
  const script = [
    `Add-Type -TypeDefinition @'\n${WINDOWS_FIND}\n'@`,
    `[AhpdTestRun]::Find('${TEST_RUN}=${run}') | ForEach-Object { $_ }`,
  ].join('\n');
  const listed = command('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ]);
  if (listed.status !== 0) throw new Error(`powershell: ${failure(listed)}`);
  const carriers = listed.stdout.split(/\r?\n/u).flatMap((line) => {
    const row = /^(\d+) (\d+)$/u.exec(line.trim());
    return row === null ? [] : [{ pid: Number(row[1]), ppid: Number(row[2]) }];
  });
  return { carriers };
};

/** The processes carrying the run's name on this platform, and this process's group where it has one. */
const carriersOf = (run: string): { carriers: Carrier[]; group?: number } => {
  if (process.platform === 'linux') return onLinux(run);
  if (process.platform === 'darwin') return onMac(run);
  if (process.platform === 'win32') return onWindows(run);
  throw new Error(`no way to read another process's environment on ${process.platform}`);
};

/** Whether `pid` is still there. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
};

/** What the cleanup is told to leave running. */
export interface ReapOptions {
  /** The pid whose own children are left: the runner's workers, which close after the teardown. */
  spare?: number;
  /** Where each line about a thing left behind goes. */
  say?: (line: string) => void;
}

/**
 * Stop every process carrying the run's name, on Linux and macOS by its group
 * and on Windows by its tree.
 *
 * A group is stopped whole where its leader carries the name, which takes the
 * processes in it that dropped the name from their environment; never this
 * process's own group, which holds the runner and whatever started it. Any
 * other carrier is stopped alone. On Windows `taskkill /T` takes the carrier's
 * whole tree. This process and the children of `spare` are left.
 */
const stopProcesses = (run: string, { spare, say }: Required<Pick<ReapOptions, 'say'>> & ReapOptions): void => {
  const end = Date.now() + GONE_MS;
  const refused = new Map<number, string>();
  for (;;) {
    const { carriers, group } = carriersOf(run);
    const left = carriers.filter((one) => one.pid !== process.pid && (spare === undefined || one.ppid !== spare));
    if (left.length === 0 || Date.now() > end) {
      for (const one of left) say(`test-reap: process ${String(one.pid)} of run ${run} was left running: ${refused.get(one.pid) ?? 'it did not stop'}`);
      return;
    }
    const pids = new Set(left.map((one) => one.pid));
    for (const one of left) {
      if (process.platform === 'win32') {
        const ran = command('taskkill', ['/T', '/F', '/PID', String(one.pid)]);
        if (ran.status !== 0 && alive(one.pid)) refused.set(one.pid, failure(ran));
        continue;
      }
      const whole = one.pgid !== undefined && one.pgid > 1 && one.pgid !== group && pids.has(one.pgid);
      try { process.kill(whole ? -(one.pgid as number) : one.pid, 'SIGKILL'); }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ESRCH') refused.set(one.pid, code ?? String(error));
      }
    }
    pause(100);
  }
};

/**
 * The prefix of the volume a machine's own git directory is in, named for the
 * machine - `GIT_VOLUME` in `packages/computer/src/gitdir.ts`.
 */
export const GIT_VOLUME = 'ahpd-git';

/** Each named volume a container mounts, by the container's name. */
const mountsOf = (containers: string[]): Map<string, string[]> => {
  const inspected = command('docker', ['inspect', '--format', '{{.Name}}{{range .Mounts}}{{if eq .Type "volume"}} {{.Name}}{{end}}{{end}}', ...containers]);
  return new Map(inspected.stdout.split(/\r?\n/u).filter((line) => line.trim() !== '').map((line) => {
    const [name = '', ...volumes] = line.trim().split(' ');
    return [name.replace(/^\//u, ''), volumes];
  }));
};

/**
 * Remove every container carrying the run's label, then every volume.
 *
 * The volumes are the ones carrying the label, and each container's own git
 * volume: Docker makes that one with the container, from its `-v`, so it
 * carries no label, and it is named for the container, so it is no other
 * container's. A volume another container still mounts is refused by Docker,
 * and said.
 */
const removeDocker = (run: string, say: (line: string) => void): void => {
  const filter = `label=${TEST_RUN_LABEL}=${run}`;
  const listOf = (what: string, args: string[]): string[] | undefined => {
    const listed = command('docker', args);
    if (listed.status !== 0) {
      say(`test-reap: the ${what} of run ${run} could not be listed: ${failure(listed)}`);
      return undefined;
    }
    return listed.stdout.split(/\r?\n/u).map((one) => one.trim()).filter((one) => one !== '');
  };
  const removed = (what: string, args: string[], names: string[]): void => {
    if (names.length === 0) return;
    const ran = command('docker', [...args, ...names]);
    if (ran.status !== 0) say(`test-reap: the ${what} ${names.join(', ')} of run ${run} were not all removed: ${failure(ran)}`);
  };
  // No Docker on this machine, so nothing of the run's is in one.
  const probe = command('docker', ['--version']);
  if ((probe.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return;
  const containers = listOf('containers', ['ps', '-aq', '--filter', filter]) ?? [];
  const own = containers.length === 0
    ? []
    : [...mountsOf(containers)].flatMap(([name, volumes]) => volumes.filter((one) => one === `${GIT_VOLUME}-${name}`));
  removed('containers', ['rm', '-f'], containers);
  const volumes = listOf('volumes', ['volume', 'ls', '-q', '--filter', filter]) ?? [];
  removed('volumes', ['volume', 'rm', '-f'], [...new Set([...volumes, ...own])]);
};

/**
 * Stop the run's processes, then remove its containers and volumes.
 *
 * The processes go first, so a `docker run` still in flight makes nothing
 * after the listing. Nothing here throws.
 */
export const reap = (run: string, options: ReapOptions = {}): void => {
  const say = options.say ?? ((line: string) => { console.warn(line); });
  try { stopProcesses(run, { ...options, say }); }
  catch (error) { say(`test-reap: the processes of run ${run} were not stopped: ${error instanceof Error ? error.message : String(error)}`); }
  try { removeDocker(run, say); }
  catch (error) { say(`test-reap: the Docker objects of run ${run} were not removed: ${error instanceof Error ? error.message : String(error)}`); }
};

/**
 * Clean up after the run however it ends, and answer the teardown.
 *
 * The teardown is what a run that ends by itself calls, and it leaves the
 * runner's workers to close after it. A run stopped by `SIGINT` or `SIGTERM`
 * calls no teardown: vitest answers the signal with `process.exit()`, so the
 * cleanup runs in the `exit` handler instead, and takes the workers too. A
 * process with no handler of its own for the signal is given one that exits
 * the same way. The cleanup runs once.
 */
export const armReap = (run: string, say?: (line: string) => void): (() => void) => {
  let done = false;
  const once = (spare?: number): void => {
    if (done) return;
    done = true;
    reap(run, { ...(spare === undefined ? {} : { spare }), ...(say === undefined ? {} : { say }) });
  };
  process.once('exit', () => { once(); });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    if (process.listenerCount(signal) === 0) process.once(signal, () => { process.exit(128 + constants.signals[signal]); });
  }
  return () => { once(process.pid); };
};
