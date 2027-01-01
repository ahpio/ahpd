import { expect, it } from 'vitest';
import { channelsChannel } from '../src/channels/moved.js';

it('answers a revision and says each move to its subscribers', async () => {
  const sent: unknown[] = [];
  const offers = channelsChannel();
  offers.bind({ publish: (uri, action) => { sent.push([uri, action]); }, subscribers: () => [], localeOf: () => undefined });
  expect(await offers.channel.snapshot('x-ahpd-channels://', undefined, 'c')).toEqual({ revision: 0 });
  offers.moved();
  offers.moved();
  expect(sent).toEqual([
    ['x-ahpd-channels://', { type: 'x-ahpd-channels/changed', revision: 1 }],
    ['x-ahpd-channels://', { type: 'x-ahpd-channels/changed', revision: 2 }],
  ]);
  expect(await offers.channel.snapshot('x-ahpd-channels://', undefined, 'c')).toEqual({ revision: 2 });
  await expect(Promise.resolve().then(() => offers.channel.snapshot('x-ahpd-channels://nope', undefined, 'c'))).rejects.toThrow(/No channel/);
  expect(await offers.channel.authorize!('x-ahpd-channels://', {} as never)).toBe(true);
});
