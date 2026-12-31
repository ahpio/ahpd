import { expect, it } from 'vitest';
import { botTalksBetween, markIn, pairOf, relationOf, relationSentence, TALK_META } from '../src/pairs.js';
import type { TalkMark, TalkSeams, TalkWords } from '../src/pairs.js';
import type { BotRecord } from '../src/record.js';
import type { Bag, Owner } from '@ahpd/sdk';

/*
 * Talks between two bots, with every seam the plugin gives them faked: which
 * talk and which chats exist, what was posted and what each chat was sent.
 */

const botNamed = (id: string, owner: Owner = 'user:soft'): BotRecord => ({ id, name: id[0]!.toUpperCase() + id.slice(1), owner } as BotRecord);

const world = (over: Partial<TalkSeams> = {}) => {
  const bots: Record<string, BotRecord> = { ember: botNamed('ember'), exo: botNamed('exo'), atlas: botNamed('atlas', 'user:other') };
  // Which session is whose: a talk of Softov's with Ember, and each bot's private session.
  const sessionsOf: Record<string, string> = { 'ahp-session:/softov-ember': 'ember', 'ahp-session:/ember-private': 'ember', 'ahp-session:/exo-private': 'exo' };
  const talks = new Map<string, string>();
  const chats = new Map<string, string>();
  const posted: [string, string, string][] = [];
  const sent: [string, Bag][] = [];
  const told: string[] = [];
  const made: string[] = [];
  const started: [string, string, string][] = [];
  const marks = new Map<string, TalkMark>();
  const refusing = new Set<string>();
  let count = 0;
  const seams: TalkSeams = {
    name: 'bot',
    bot: (slug) => bots[slug],
    botOf: async (session) => sessionsOf[session],
    privateOf: async (bot) => `ahp-session:/${bot.id}-private`,
    talks: { get: async (pair) => talks.get(pair), put: async (pair, session) => { talks.set(pair, session); } },
    chats: { get: async (bot, other) => chats.get(`${bot}/${other}`), put: async (bot, other, chat) => { chats.set(`${bot}/${other}`, chat); } },
    makeTalk: async (_owner, from, to) => {
      const uri = `ahp-session:/talk-${from.id}-${to.id}`;
      made.push(uri);
      return uri;
    },
    opens: async (session) => made.includes(session),
    post: async (talk, slug, text) => { posted.push([talk, slug, text]); },
    startChat: async (bot, session, title) => {
      count += 1;
      const chat = `ahp-chat:/${bot.id}-talk-${count}`;
      started.push([bot.id, session, title]);
      return chat;
    },
    send: async (chat, action) => {
      if (refusing.has(chat)) throw new Error(`${chat} is gone`);
      sent.push([chat, action]);
    },
    running: async (chat) => marks.get(chat),
    text: (kind, words) => `${kind} from ${words.from}: ${words.message ?? words.answer}`,
    now: () => 'now',
    hops: 3,
    tell: (_bot, text) => { told.push(text); },
    problem: () => {},
    ...over,
  };
  const between = botTalksBetween(seams);
  return { between, talks, chats, posted, sent, told, made, started, marks, refusing };
};

const markOf = (action: Bag | undefined): TalkMark | undefined => markIn(((action?.['message'] as Bag | undefined)?.['_meta']));

it('posts a message in the talk of the two bots and wakes the other bot in its chat for the talk, made once', async () => {
  const { between, talks, posted, sent, made, started } = world();
  const answer = await between.send({ target: 'bot:exo', message: ' Five post ideas? ', session: 'ahp-session:/softov-ember', chat: 'ahp-chat:/ember-back', turnId: 't1' });

  expect(made).toEqual(['ahp-session:/talk-ember-exo']);
  expect(talks.get(pairOf('exo', 'ember'))).toBe('ahp-session:/talk-ember-exo');
  expect(posted).toEqual([['ahp-session:/talk-ember-exo', 'ember', 'Five post ideas?']]);
  // Exo works in its own private session, in a chat for this talk.
  expect(started).toEqual([['exo', 'ahp-session:/exo-private', 'Exo · with Ember']]);
  expect(sent).toHaveLength(1);
  expect(sent[0]![0]).toBe('ahp-chat:/exo-talk-1');
  expect(sent[0]![1]).toMatchObject({ type: 'chat/pendingMessageSet', kind: 'queued', message: { text: 'message from Ember: Five post ideas?', origin: { kind: 'agent' } } });
  expect(markOf(sent[0]![1])).toEqual({ kind: 'message', talk: 'ahp-session:/talk-ember-exo', from: 'ember', to: 'exo', hops: 1, replyTo: 'ahp-chat:/ember-back' });
  expect(answer).toMatchObject({ sent: true, to: 'bot:exo', talk: 'ahp-session:/talk-ember-exo' });

  // A second message finds the same talk and the same chat.
  await between.send({ target: 'bot:exo', message: 'And a sixth?', session: 'ahp-session:/softov-ember', chat: 'ahp-chat:/ember-back' });
  expect(made).toHaveLength(1);
  expect(started).toHaveLength(1);
  expect(sent[1]![0]).toBe('ahp-chat:/exo-talk-1');
});

it('refuses a chat that is no bot\'s, a bot that is not there, itself, another owner\'s bot, and an empty message', async () => {
  const { between, sent } = world();
  await expect(between.send({ target: 'bot:exo', message: 'hi', session: 'ahp-session:/nobody' })).rejects.toThrow(/no bot's/);
  await expect(between.send({ target: 'bot:exo', message: 'hi' })).rejects.toThrow(/no bot's/);
  await expect(between.send({ target: 'bot:nobody', message: 'hi', session: 'ahp-session:/softov-ember' })).rejects.toThrow(/no bot nobody/);
  await expect(between.send({ target: 'bot:ember', message: 'hi', session: 'ahp-session:/softov-ember' })).rejects.toThrow(/itself/);
  await expect(between.send({ target: 'bot:atlas', message: 'hi', session: 'ahp-session:/softov-ember' })).rejects.toThrow(/another owner/);
  await expect(between.send({ target: 'bot:exo', message: '  ', session: 'ahp-session:/softov-ember' })).rejects.toThrow(/say/);
  expect(sent).toEqual([]);
});

it('posts the answer as the bot and wakes only the chat that wrote, one hop as far from a person', async () => {
  const { between, posted, sent } = world();
  await between.send({ target: 'bot:exo', message: 'ideas?', session: 'ahp-session:/softov-ember', chat: 'ahp-chat:/ember-back' });
  const mark = markOf(sent[0]![1])!;

  await between.ended({ chat: 'ahp-chat:/exo-talk-1', mark, text: ' Here are five. ' });
  expect(posted.at(-1)).toEqual(['ahp-session:/talk-ember-exo', 'exo', 'Here are five.']);
  expect(sent).toHaveLength(2);
  expect(sent[1]![0]).toBe('ahp-chat:/ember-back');
  expect(sent[1]![1]).toMatchObject({ message: { text: 'answer from Exo: Here are five.' } });
  expect(markOf(sent[1]![1])).toEqual({ kind: 'answer', talk: 'ahp-session:/talk-ember-exo', from: 'exo', to: 'ember', hops: 1 });

  // The turn an answer woke ends with nothing posted and nobody woken.
  await between.ended({ chat: 'ahp-chat:/ember-back', mark: markOf(sent[1]![1]), text: 'thanks' });
  expect(sent).toHaveLength(2);
  expect(posted).toHaveLength(2);
});

it('says a failed or stopped turn to the chat that wrote, and posts nothing in the talk', async () => {
  const { between, posted, sent } = world();
  await between.send({ target: 'bot:exo', message: 'ideas?', session: 'ahp-session:/softov-ember', chat: 'ahp-chat:/ember-back' });
  const mark = markOf(sent[0]![1])!;

  await between.ended({ chat: 'ahp-chat:/exo-talk-1', mark, text: '', failed: 'the model is down' });
  expect(sent[1]![1]).toMatchObject({ message: { text: 'answer from Exo: Exo could not answer: the model is down' } });
  await between.ended({ chat: 'ahp-chat:/exo-talk-1', mark, text: 'half', cancelled: true });
  expect(sent[2]![1]).toMatchObject({ message: { text: 'answer from Exo: Exo was stopped before it answered.' } });
  expect(posted).toHaveLength(1);
});

it('wakes the asker in its own chat for the talk where the chat that wrote is gone', async () => {
  const { between, sent, refusing, started } = world();
  await between.send({ target: 'bot:exo', message: 'ideas?', session: 'ahp-session:/softov-ember', chat: 'ahp-chat:/ember-back' });
  refusing.add('ahp-chat:/ember-back');

  await between.ended({ chat: 'ahp-chat:/exo-talk-1', mark: markOf(sent[0]![1]), text: 'five' });
  expect(started.at(-1)).toEqual(['ember', 'ahp-session:/ember-private', 'Ember · with Exo']);
  expect(sent.at(-1)![0]).toBe('ahp-chat:/ember-talk-2');
  expect(markOf(sent.at(-1)![1])).toMatchObject({ kind: 'answer', to: 'ember' });
});

it('starts a new chat for the talk where the one kept takes no message', async () => {
  const { between, sent, chats, refusing } = world();
  chats.set('exo/ember', 'ahp-chat:/exo-old');
  refusing.add('ahp-chat:/exo-old');
  await between.send({ target: 'bot:exo', message: 'ideas?', session: 'ahp-session:/softov-ember', chat: 'ahp-chat:/ember-back' });
  expect(sent[0]![0]).toBe('ahp-chat:/exo-talk-1');
  expect(chats.get('exo/ember')).toBe('ahp-chat:/exo-talk-1');
});

it('counts each message from a chat a talk woke as one hop further, and refuses the one past the limit and tells the owner', async () => {
  const { between, sent, told, marks } = world();
  // A chat a person woke: one hop.
  await between.send({ target: 'bot:exo', message: 'one', session: 'ahp-session:/softov-ember', chat: 'ahp-chat:/ember-back' });
  expect(markOf(sent[0]![1])?.hops).toBe(1);

  // Exo's chat runs on that message and writes to Ember: two hops.
  marks.set('ahp-chat:/exo-talk-1', markOf(sent[0]![1])!);
  await between.send({ target: 'bot:ember', message: 'two', session: 'ahp-session:/exo-private', chat: 'ahp-chat:/exo-talk-1' });
  expect(markOf(sent[1]![1])?.hops).toBe(2);

  // Ember's chat runs on that one and writes back: three, the limit.
  marks.set('ahp-chat:/ember-talk-2', markOf(sent[1]![1])!);
  await between.send({ target: 'bot:exo', message: 'three', session: 'ahp-session:/ember-private', chat: 'ahp-chat:/ember-talk-2' });
  expect(markOf(sent[2]![1])?.hops).toBe(3);

  // The fourth is refused, and the owner told.
  marks.set('ahp-chat:/exo-talk-1', markOf(sent[2]![1])!);
  await expect(between.send({ target: 'bot:ember', message: 'four', session: 'ahp-session:/exo-private', chat: 'ahp-chat:/exo-talk-1' }))
    .rejects.toThrow(/3 messages with no person in between/);
  expect(told).toEqual(['Exo and Ember have sent each other 3 messages with no person in between, so Exo\'s next message was not sent.']);
  expect(sent).toHaveLength(3);

  // A chat a person woke again starts at one.
  await between.send({ target: 'bot:exo', message: 'fresh', session: 'ahp-session:/softov-ember', chat: 'ahp-chat:/ember-back' });
  expect(markOf(sent[3]![1])?.hops).toBe(1);
});

it('reads a talk mark only where it is whole', () => {
  expect(markIn(undefined)).toBeUndefined();
  expect(markIn({ [TALK_META]: { kind: 'message', talk: 't', from: 'a', to: 'b', hops: 0 } })).toBeUndefined();
  expect(markIn({ [TALK_META]: { kind: 'other', talk: 't', from: 'a', to: 'b', hops: 1 } })).toBeUndefined();
  expect(markIn({ [TALK_META]: { kind: 'answer', talk: 't', from: 'a', to: 'b', hops: 2, replyTo: '' } })).toEqual({ kind: 'answer', talk: 't', from: 'a', to: 'b', hops: 2 });
});

it('takes the talk chats the rows keep after a restart, and reads the end of no other chat', async () => {
  const { between, sent } = world();
  between.load(['ahp-chat:/kept']);
  expect(between.isTalkChat('ahp-chat:/kept')).toBe(true);
  expect(between.isTalkChat('ahp-chat:/other')).toBe(false);
  await between.ended({ chat: 'ahp-chat:/other', mark: { kind: 'message', talk: 't', from: 'ember', to: 'exo', hops: 1, replyTo: 'x' }, text: 'hi' });
  expect(sent).toEqual([]);
});

it('suggests bot:<slug> for a session of a bot, by its URI or its link, and nothing for another session', async () => {
  const { between } = world();
  expect(await between.suggest?.('ahp-session:/softov-ember')).toBe('That session is Ember\'s. To write to Ember, use send_message with session "bot:ember"; the answer comes back to the chat that wrote.');
  expect(await between.suggest?.('agent-host-session://bot-chat/exo-private?chat=x')).toContain('"bot:exo"');
  expect(await between.suggest?.('ahp-session:/nobody')).toBeUndefined();
});

/*
 * What the bot that wrote is to the one it wrote to, read from the manager
 * tree at each message: its manager at any depth, a bot that works for it, or
 * a colleague. The sentence is guidance, and the template places it.
 */
it('tells each bot what the other is to it: its manager, a bot that works for it, or a colleague', async () => {
  const words: TalkWords[] = [];
  const { between, sent } = world({ text: (_kind, said) => { words.push(said); return said.relation; } });
  const tree: Record<string, BotRecord> = {
    lead: { ...botNamed('lead') },
    ember: { ...botNamed('ember'), manager: 'lead' } as BotRecord,
    exo: { ...botNamed('exo'), manager: 'ember' } as BotRecord,
    nova: botNamed('nova'),
  };
  expect(relationOf((slug) => tree[slug], tree['lead']!, tree['exo']!)).toBe('manager');
  expect(relationOf((slug) => tree[slug], tree['exo']!, tree['lead']!)).toBe('worker');
  expect(relationOf((slug) => tree[slug], tree['nova']!, tree['exo']!)).toBe('colleague');
  // A loop a hand edit made is no manager of anybody.
  const loop: Record<string, BotRecord> = { a: { ...botNamed('a'), manager: 'b' } as BotRecord, b: { ...botNamed('b'), manager: 'a' } as BotRecord, c: botNamed('c') };
  expect(relationOf((slug) => loop[slug], loop['c']!, loop['a']!)).toBe('colleague');

  // Ember and Exo of the world have no manager: colleagues, both ways.
  await between.send({ target: 'bot:exo', message: 'Five post ideas?', session: 'ahp-session:/ember-private', chat: 'ahp-chat:/ember-back' });
  expect(words[0]?.relation).toBe(relationSentence('colleague', 'Ember'));
  await between.ended({ chat: 'ahp-chat:/exo-talk-1', mark: markOf(sent[0]![1]), text: 'five' });
  expect(words[1]?.relation).toBe(relationSentence('colleague', 'Exo'));
  expect(relationSentence('manager', 'Lead')).toMatch(/^Lead is your manager/);
  expect(relationSentence('worker', 'Exo')).toMatch(/^Exo works for you/);
});

/*
 * A send the host did not confirm in time may still be queued: the other
 * bot's chat may be waking, and takes the message late. Sent again to a new
 * chat, the bot reads it twice and answers twice, so it is not sent again,
 * neither a message nor an answer.
 */
it('sends a message or an answer the host did not confirm in time to no other chat', async () => {
  const late = new Set<string>();
  const problems: string[] = [];
  const said: [string, Bag][] = [];
  const { between, started } = world({
    send: async (chat, action) => {
      said.push([chat, action]);
      if (late.has(chat)) throw new Error('not confirmed');
    },
    unconfirmed: (error) => error instanceof Error && error.message === 'not confirmed',
    problem: (line) => { problems.push(line); },
  });

  late.add('ahp-chat:/exo-talk-1');
  await between.send({ target: 'bot:exo', message: 'Five post ideas?', session: 'ahp-session:/ember-private', chat: 'ahp-chat:/ember-back' });
  expect(started.map(([bot]) => bot)).toEqual(['exo']);
  expect(said.map(([chat]) => chat)).toEqual(['ahp-chat:/exo-talk-1']);
  expect(problems[0]).toMatch(/did not confirm a message in time, and it is not sent again/);

  late.add('ahp-chat:/ember-back');
  await between.ended({ chat: 'ahp-chat:/exo-talk-1', mark: markOf(said[0]![1]), text: 'five' });
  expect(said.map(([chat]) => chat)).toEqual(['ahp-chat:/exo-talk-1', 'ahp-chat:/ember-back']);
  expect(started.map(([bot]) => bot)).toEqual(['exo']);
  expect(problems[1]).toMatch(/did not confirm exo's answer in time, and it is not sent again/);
});
