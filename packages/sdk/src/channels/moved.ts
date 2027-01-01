/**
 * `x-ahpd-channels`: one number that moves whenever what the host offers moves.
 *
 * A host's channels, lists and operations are read by a client once, from the
 * root, when it connects. A collection made or archived later, by another
 * client or an agent, changes them, and nothing else says so. This channel
 * says so: its state is a revision, and each change sends
 * `x-ahpd-channels/changed` with the new one. A client that sees the revision
 * move reads what the host offers again.
 *
 * It holds nothing else, so every connection may subscribe.
 */

import { RpcError } from '../rpc.js';
import type { ChannelHandle, PluginChannel } from '../types/plugin.js';
import type { Grant } from '../types/users.js';

const SCHEME = 'x-ahpd-channels';
const URI = `${SCHEME}://`;

/** What a subscribe answers, and what `x-ahpd-channels/changed` carries. */
export interface ChannelsRevision {
  revision: number;
}

/** The offers channel, and the step its server takes after the host took a new fold. */
export interface ChannelsChannel {
  /** The channel's scheme, `x-ahpd-channels`. */
  scheme: string;
  /** What `registerChannel` takes. */
  channel: PluginChannel;
  /** The handle every send goes through. */
  bind(handle: ChannelHandle): void;
  /** What the host offers moved: raise the revision and tell each subscriber. */
  moved(): void;
}

/** A channel that says when what the host offers has moved. */
export function channelsChannel(): ChannelsChannel {
  let handle: ChannelHandle | undefined;
  let revision = 0;
  return {
    scheme: SCHEME,
    channel: {
      grant: 'channels:read' as Grant,
      authorize: async () => true,
      describe: () => ({ title: 'Channels', description: 'A number that moves when the channels, lists and operations the host offers move.' }),
      snapshot: async (asked) => {
        if (asked !== URI) throw new RpcError(-32001, `No channel at ${asked}; the channel is ${URI}`);
        return { revision } satisfies ChannelsRevision;
      },
    },
    bind: (given) => { handle = given; },
    moved: () => {
      revision += 1;
      handle?.publish(URI, { type: `${SCHEME}/changed`, revision });
    },
  };
}
