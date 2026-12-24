import type { PluginHost } from '@ahpd/sdk';

/**
 * A plugin whose options include `readOnly: true` fields at the top level,
 * nested inside an object, inside an array, under `additionalProperties`, and
 * combined with `secret: true`, beside an ordinary editable `region`.
 */

export const name = 'readonly';

export function apply(_host: PluginHost): void {}
