/**
 * A path inside a folder, and nothing outside it.
 *
 * A plugin that reads or writes a file a model named keeps it inside a folder
 * the host gave it, such as `ActionCall.files`, the calling session's
 * attachments. `isInside` is the check on the path as written. `resolveInside`
 * also follows each link on the way, so a link inside the folder that points
 * out of it is refused as well.
 */

import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Whether `path` is `root` or a path under it, as the two are written. */
export const isInside = (root: string, path: string): boolean => {
  const rest = relative(resolve(root), resolve(root, path));
  return rest === '' || (rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest));
};

/** The real path of `path`, or of the nearest folder above it that exists, with the rest added back. */
const realOrNearest = async (path: string): Promise<string> => {
  let tail = '';
  let at = path;
  for (;;) {
    try {
      const real = await realpath(at);
      return tail === '' ? real : resolve(real, tail);
    }
    catch {
      const up = dirname(at);
      if (up === at) return path;
      tail = tail === '' ? relative(up, at) : join(relative(up, at), tail);
      at = up;
    }
  }
};

/**
 * The absolute path of `path` inside `root`, or a refusal.
 *
 * A relative `path` is read from `root`. The answer is refused when the path
 * leaves `root` as written, or when a link on the way leads out of it. A path
 * that does not exist yet, which a download writes, is checked through the
 * nearest folder above it that does. The message names the path the caller
 * gave and never `root`.
 */
export const resolveInside = async (root: string, path: string): Promise<string> => {
  if (root.trim() === '') throw new Error(`${path} is outside the allowed folders`);
  const wanted = resolve(root, path);
  if (!isInside(root, wanted)) throw new Error(`${path} is outside the allowed folders`);
  const realRoot = await realOrNearest(resolve(root));
  const realWanted = await realOrNearest(wanted);
  if (!isInside(realRoot, realWanted)) throw new Error(`${path} is outside the allowed folders`);
  return wanted;
};

/**
 * The absolute path of `path` inside the first of `roots` that holds it, or a refusal.
 *
 * A relative `path` is read from the first root. A list with no root refuses
 * every path.
 */
export const resolveInsideAny = async (roots: readonly string[], path: string): Promise<string> => {
  const usable = roots.filter((one) => one.trim() !== '');
  if (usable.length === 0) throw new Error(`${path} is outside the allowed folders`);
  const candidates = isAbsolute(path) ? usable.filter((one) => isInside(one, path)) : usable.slice(0, 1);
  for (const root of candidates) {
    try {
      return await resolveInside(root, path);
    }
    catch {
      // The next root may hold it.
    }
  }
  throw new Error(`${path} is outside the allowed folders`);
};
