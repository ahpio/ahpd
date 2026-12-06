import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { reason } from '@ahpd/sdk';
import type { Bag, Group, GroupHead, GroupStore, Participant } from '@ahpd/sdk';

/**
 * The host's group chats, kept between restarts.
 *
 * One JSON-lines file for each group under `folder`, named by a hash of the
 * group's id so any id makes a safe name. Its first line is the group's head,
 * and each line after it is either its participants, the last of which stand,
 * or one message. A line that does not parse is said through `onProblem` and
 * skipped, and the lines around it are kept: a group is never read back empty
 * because one line was torn.
 */
export interface FileGroupsOptions {
  folder: string;
  onProblem?(message: string): void;
}

/** One line of a group's file. */
type Line =
  | { kind: 'head'; version: 1; head: GroupHead }
  | { kind: 'participants'; participants: Participant[] }
  | { kind: 'turn'; turn: Bag };

const nameOf = (id: string): string => `${createHash('sha256').update(id, 'utf8').digest('hex').slice(0, 32)}.jsonl`;

export function fileGroups(options: FileGroupsOptions): GroupStore {
  const told = (message: string): void => { options.onProblem?.(message); };
  const fileOf = (id: string): string => join(options.folder, nameOf(id));

  /** A group's file read: its head, its participants and its turns, or nothing where there is none. */
  const readFileOf = async (file: string): Promise<(Group & { turns: Bag[] }) | undefined> => {
    let text: string;
    try { text = await readFile(file, 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') told(`Could not read ${file}: ${reason(error)}`);
      return undefined;
    }
    let head: GroupHead | undefined;
    let participants: Participant[] = [];
    const turns: Bag[] = [];
    text.split('\n').forEach((raw, at) => {
      if (raw.trim() === '') return;
      let line: Line;
      try { line = JSON.parse(raw) as Line; }
      catch {
        told(`${file} line ${at + 1} is not JSON, and was skipped`);
        return;
      }
      if (line.kind === 'head' && line.version === 1 && typeof line.head?.id === 'string') head = line.head;
      else if (line.kind === 'participants' && Array.isArray(line.participants)) participants = line.participants;
      else if (line.kind === 'turn' && typeof line.turn === 'object' && line.turn !== null) turns.push(line.turn);
      else told(`${file} line ${at + 1} is not a line of a group, and was skipped`);
    });
    if (head === undefined) {
      told(`${file} names no group this version can read, and was left alone`);
      return undefined;
    }
    return { head, participants, turns };
  };

  /** Add lines to a group's file, its folder made where it is not there yet. */
  const write = async (id: string, lines: Line[]): Promise<void> => {
    await mkdir(options.folder, { recursive: true });
    await appendFile(fileOf(id), lines.map((one) => `${JSON.stringify(one)}\n`).join(''));
  };

  return {
    list: async () => {
      let names: string[];
      try { names = (await readdir(options.folder)).filter((one) => one.endsWith('.jsonl')).sort(); }
      catch { return []; }
      const heads: GroupHead[] = [];
      for (const name of names) {
        const read = await readFileOf(join(options.folder, name));
        if (read !== undefined) heads.push(read.head);
      }
      return heads;
    },
    read: async (id) => {
      const read = await readFileOf(fileOf(id));
      return read === undefined || read.head.id !== id ? undefined : { head: read.head, participants: read.participants };
    },
    create: async (head, participants) => {
      if (await readFileOf(fileOf(head.id)) !== undefined) return;
      await write(head.id, [{ kind: 'head', version: 1, head }, { kind: 'participants', participants: [...participants] }]);
    },
    setParticipants: async (id, participants) => { await write(id, [{ kind: 'participants', participants: [...participants] }]); },
    append: async (id, turn) => { await write(id, [{ kind: 'turn', turn }]); },
    turns: async (id, last) => {
      const turns = (await readFileOf(fileOf(id)))?.turns ?? [];
      return last === undefined ? turns : turns.slice(-last);
    },
  };
}
