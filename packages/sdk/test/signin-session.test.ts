import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSignInSessions, type SignInFlow, type SignInSessions } from '../src/signin/session.js';
import { RpcError } from '../src/rpc.js';

/*
 * The sign-in table alone, with a fake flow each case builds and fake timers.
 * Nothing here reaches a vendor or a channel.
 */

const shown = { url: 'https://example.test/device', code: 'ABCD-1234', expires: 600 };

let sessions: SignInSessions<string>;
beforeEach(() => { vi.useFakeTimers(); sessions = createSignInSessions<string>(); });
afterEach(() => { sessions.dispose(); vi.useRealTimers(); });

const caught = async (work: Promise<unknown>): Promise<RpcError> => {
  try { await work; } catch (error) { return error as RpcError; }
  throw new Error('it did not throw');
};

describe('a wait flow', () => {
  it('answers what it shows, and finishes when its promise settles', async () => {
    let done!: (value: string) => void;
    const begin = vi.fn(() => Promise.resolve<SignInFlow<string>>({ kind: 'wait', shown, done: new Promise<string>((resolve) => { done = resolve; }) }));
    const started = await sessions.start('ad', 'codex', begin);
    expect(started).toMatchObject({ kind: 'wait', url: shown.url, code: shown.code, expires: 600, resumed: false });
    const finished = sessions.finish('ad', started.state);
    done('signed in');
    await expect(finished).resolves.toBe('signed in');
  });

  it('answers the same state to a repeated start, and builds the flow once', async () => {
    const begin = vi.fn(() => Promise.resolve<SignInFlow<string>>({ kind: 'wait', shown, done: new Promise<string>(() => {}) }));
    const first = await sessions.start('ad', 'codex', begin);
    const again = await sessions.start('ad', 'codex', begin);
    expect(again).toMatchObject({ state: first.state, code: shown.code, resumed: true });
    expect(begin).toHaveBeenCalledTimes(1);
    expect(sessions.shown('ad', 'codex')?.state).toBe(first.state);
  });

  it('builds the flow once for two starts at the same moment', async () => {
    const begin = vi.fn(() => Promise.resolve<SignInFlow<string>>({ kind: 'wait', shown, done: new Promise<string>(() => {}) }));
    const [one, two] = await Promise.all([sessions.start('ad', 'codex', begin), sessions.start('ad', 'codex', begin)]);
    expect(two.state).toBe(one.state);
    expect(begin).toHaveBeenCalledTimes(1);
  });

  it('keeps one sign-in for each key, and for each caller', async () => {
    const begin = (): Promise<SignInFlow<string>> => Promise.resolve({ kind: 'wait', shown, done: new Promise<string>(() => {}) });
    const a = await sessions.start('ad', 'codex', begin);
    const b = await sessions.start('ad', 'agy', begin);
    const c = await sessions.start('ed', 'codex', begin);
    expect(new Set([a.state, b.state, c.state]).size).toBe(3);
  });

  it('answers the settled outcome again until it expires, and a start after it begins afresh', async () => {
    const begin = vi.fn(() => Promise.resolve<SignInFlow<string>>({ kind: 'wait', shown, done: Promise.resolve('ok') }));
    const first = await sessions.start('ad', 'codex', begin);
    await expect(sessions.finish('ad', first.state)).resolves.toBe('ok');
    await expect(sessions.finish('ad', first.state)).resolves.toBe('ok');
    const next = await sessions.start('ad', 'codex', begin);
    expect(next.state).not.toBe(first.state);
    expect(begin).toHaveBeenCalledTimes(2);
  });

  it('ends with the flow\'s own refusal, and says nothing else of a failure', async () => {
    const own = await sessions.start('ad', 'own', () => Promise.resolve({ kind: 'wait', shown, done: Promise.reject(new RpcError(-32602, 'It was refused')) }));
    expect((await caught(sessions.finish('ad', own.state))).message).toBe('It was refused');
    const other = await sessions.start('ad', 'other', () => Promise.resolve({ kind: 'wait', shown, done: Promise.reject(new Error('secret-handle-123')) }));
    const error = await caught(sessions.finish('ad', other.state));
    expect(error.message).toBe('The sign-in did not finish');
    expect(error.message).not.toContain('secret-handle-123');
  });
});

describe('the caller', () => {
  it('is the only one who finishes a sign-in, and another is refused as not theirs, and burns nothing', async () => {
    const started = await sessions.start('ad', 'codex', () => Promise.resolve({ kind: 'wait', shown, done: new Promise<string>(() => {}) }));
    const wrong = await caught(sessions.finish('ed', started.state));
    expect(wrong.code).toBe(-32009);
    expect(wrong.message).toBe('This sign-in is not yours to finish');
    const none = await caught(sessions.finish('ad', 'no-such-state'));
    expect(none.code).toBe(-32602);
    expect(sessions.shown('ed', 'codex')).toBeUndefined();
    expect(sessions.shown('ad', 'codex')?.state).toBe(started.state);
  });

  it('is nothing for the root connection, which has its own sign-ins', async () => {
    const started = await sessions.start(undefined, 'codex', () => Promise.resolve({ kind: 'wait', shown, done: Promise.resolve('root') }));
    await expect(sessions.finish(undefined, started.state)).resolves.toBe('root');
    await caught(sessions.finish('ad', started.state));
  });

  it('keeps ten, and drops the oldest when an eleventh starts', async () => {
    const begin = (): Promise<SignInFlow<string>> => Promise.resolve({ kind: 'wait', shown, done: new Promise<string>(() => {}) });
    const first = await sessions.start('ad', 'k0', begin);
    for (let at = 1; at <= 10; at += 1) await sessions.start('ad', `k${String(at)}`, begin);
    await caught(sessions.finish('ad', first.state));
  });
});

describe('a poll flow', () => {
  it('asks at its interval, waits as told, and finishes on the result', async () => {
    const answers = [{ wait: 3 }, { done: 'approved' }] as const;
    let asked = 0;
    const flow: SignInFlow<string> = { kind: 'poll', shown, interval: 5, poll: () => Promise.resolve(answers[asked++]!) };
    const started = await sessions.start('ad', 'gh', () => Promise.resolve(flow));
    const finished = sessions.finish('ad', started.state);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(asked).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toBe(1);
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(finished).resolves.toBe('approved');
  });

  it('ends on a poll that fails, or that answers no wait', async () => {
    const bad = await sessions.start('ad', 'bad', () => Promise.resolve({ kind: 'poll', shown, interval: 1, poll: () => Promise.reject(new Error('x')) }));
    const finished = caught(sessions.finish('ad', bad.state));
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await finished).message).toBe('The sign-in did not finish');
    const none = await sessions.start('ad', 'none', () => Promise.resolve({ kind: 'poll', shown, interval: 1, poll: () => Promise.resolve({ wait: 0 }) }));
    const second = caught(sessions.finish('ad', none.state));
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await second).message).toBe('The sign-in answered no wait');
  });
});

describe('a code flow', () => {
  it('exchanges the pasted code once, and a second finish gets the same answer', async () => {
    const exchange = vi.fn((code: string) => Promise.resolve(`token-for-${code}`));
    const started = await sessions.start('ad', 'claude', () => Promise.resolve({ kind: 'code', shown: { url: shown.url, expires: 600 }, exchange }));
    expect(started.code).toBeUndefined();
    await expect(sessions.finish('ad', started.state, ' abc ')).resolves.toBe('token-for-abc');
    await expect(sessions.finish('ad', started.state, 'other')).resolves.toBe('token-for-abc');
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('needs a code, and the other flows take none', async () => {
    const code = await sessions.start('ad', 'a', () => Promise.resolve({ kind: 'code', shown, exchange: () => Promise.resolve('x') }));
    expect((await caught(sessions.finish('ad', code.state))).message).toContain('needs the code');
    const wait = await sessions.start('ad', 'b', () => Promise.resolve({ kind: 'wait', shown, done: new Promise<string>(() => {}) }));
    expect((await caught(sessions.finish('ad', wait.state, 'abc'))).message).toContain('state alone');
  });

  it('ends on an exchange that fails, and does not try the code again', async () => {
    const exchange = vi.fn(() => Promise.reject(new Error('HTTP 400')));
    const started = await sessions.start('ad', 'c', () => Promise.resolve({ kind: 'code', shown, exchange }));
    await caught(sessions.finish('ad', started.state, 'abc'));
    await caught(sessions.finish('ad', started.state, 'abc'));
    expect(exchange).toHaveBeenCalledTimes(1);
  });
});

describe('time and release', () => {
  it('expires, tells a waiting finish, and frees the flow once', async () => {
    const close = vi.fn();
    const started = await sessions.start('ad', 'codex', () => Promise.resolve({ kind: 'wait', shown: { ...shown, expires: 10 }, done: new Promise<string>(() => {}), close }));
    const finished = caught(sessions.finish('ad', started.state));
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await finished).message).toContain('expired');
    expect(close).toHaveBeenCalledTimes(1);
    await caught(sessions.finish('ad', started.state));
  });

  it('frees the flow when it settles, and on dispose', async () => {
    const close = vi.fn();
    const done = await sessions.start('ad', 'a', () => Promise.resolve({ kind: 'wait', shown, done: Promise.resolve('x'), close }));
    await sessions.finish('ad', done.state);
    expect(close).toHaveBeenCalledTimes(1);
    const open = vi.fn();
    await sessions.start('ad', 'b', () => Promise.resolve({ kind: 'wait', shown, done: new Promise<string>(() => {}), close: open }));
    sessions.dispose();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('drops every caller\'s sign-in under a key', async () => {
    const close = vi.fn();
    const begin = (): Promise<SignInFlow<string>> => Promise.resolve({ kind: 'wait', shown, done: new Promise<string>(() => {}), close });
    const mine = await sessions.start('ad', 'codex', begin);
    await sessions.start('ed', 'codex', begin);
    const other = await sessions.start('ad', 'agy', begin);
    sessions.drop('codex');
    expect(close).toHaveBeenCalledTimes(2);
    await caught(sessions.finish('ad', mine.state));
    expect(sessions.shown('ad', 'agy')?.state).toBe(other.state);
  });

  it('counts the seconds left in a repeated start', async () => {
    await sessions.start('ad', 'codex', () => Promise.resolve({ kind: 'wait', shown: { ...shown, expires: 100 }, done: new Promise<string>(() => {}) }));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(sessions.shown('ad', 'codex')?.expires).toBe(60);
  });
});

describe('what a channel whose page names the state needs', () => {
  it('hands the state to `begin`, and it is the state the start answers', async () => {
    let given = '';
    const started = await sessions.start('ad', 'k', (state) => {
      given = state;
      return Promise.resolve<SignInFlow<string>>({ kind: 'wait', shown, done: new Promise<string>(() => {}) });
    });
    expect(given).not.toBe('');
    expect(started.state).toBe(given);
  });

  it('peeks at a sign-in by its state alone, says when it settled, and finds none once it is gone', async () => {
    const flow: SignInFlow<string> = { kind: 'wait', shown, done: Promise.resolve('x') };
    const waiting = await sessions.start('ad', 'k', () => Promise.resolve<SignInFlow<string>>({ kind: 'wait', shown, done: new Promise<string>(() => {}) }));
    expect(sessions.peek(waiting.state)).toMatchObject({ caller: 'ad', settled: false });
    const settled = await sessions.start('ad', 'j', () => Promise.resolve(flow));
    await vi.advanceTimersByTimeAsync(0);
    expect(sessions.peek(settled.state)).toMatchObject({ settled: true });
    expect(sessions.peek('no-such-state')).toBeUndefined();
  });

  it('does not let the time running out answer while the flow writes its result', async () => {
    let busy = true;
    let done!: (value: string) => void;
    const started = await sessions.start('ad', 'k', () => Promise.resolve<SignInFlow<string>>({
      kind: 'wait', shown: { ...shown, expires: 10 }, done: new Promise<string>((resolve) => { done = resolve; }), busy: () => busy,
    }));
    const finished = sessions.finish('ad', started.state);
    await vi.advanceTimersByTimeAsync(11_000);
    busy = false;
    done('written');
    await expect(finished).resolves.toBe('written');
  });

  it('answers the time running out once a busy flow is no longer writing', async () => {
    const started = await sessions.start('ad', 'k', () => Promise.resolve<SignInFlow<string>>({
      kind: 'wait', shown: { ...shown, expires: 10 }, done: new Promise<string>(() => {}), busy: () => false,
    }));
    const finished = caught(sessions.finish('ad', started.state));
    await vi.advanceTimersByTimeAsync(11_000);
    expect((await finished).message).toBe('This sign-in has expired; start it again');
  });

  it('uses a `once` state once, even when the exchange refuses, and a second finish finds none', async () => {
    const exchange = vi.fn((code: string, context?: unknown) => Promise.reject<string>(new RpcError(-32603, `refused ${code} ${String(context)}`)));
    const started = await sessions.start('ad', 'k', () => Promise.resolve<SignInFlow<string>>({ kind: 'code', shown, once: true, exchange }));
    expect((await caught(sessions.finish('ad', started.state, 'c1', 'ctx'))).message).toBe('refused c1 ctx');
    expect((await caught(sessions.finish('ad', started.state, 'c1'))).code).toBe(-32602);
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('hands the context of a finish to the exchange', async () => {
    const started = await sessions.start('ad', 'k', () => Promise.resolve<SignInFlow<string>>({ kind: 'code', shown, exchange: (code, context) => Promise.resolve(`${code}:${String(context)}`) }));
    await expect(sessions.finish('ad', started.state, 'c1', 'reader')).resolves.toBe('c1:reader');
  });
});

describe('the time', () => {
  it('is read at a finish, so a timer that is late does not make a sign-in finishable', async () => {
    const started = await sessions.start('ad', 'k', () => Promise.resolve<SignInFlow<string>>({ kind: 'code', shown: { ...shown, expires: 10 }, exchange: () => Promise.resolve('x') }));
    vi.setSystemTime(Date.now() + 20_000);
    expect((await caught(sessions.finish('ad', started.state, 'c'))).message).toBe('This sign-in has expired; start it again');
    expect((await caught(sessions.finish('ad', started.state, 'c'))).code).toBe(-32602);
  });

  it('makes a state of 43 characters, as the connectors always made one', async () => {
    const started = await sessions.start('ad', 'k', () => Promise.resolve<SignInFlow<string>>({ kind: 'wait', shown, done: new Promise<string>(() => {}) }));
    expect(started.state).toHaveLength(43);
  });
});
