/**
 * Zero-dependency safe tar / `.tar.gz` extractor.
 *
 * Security invariants enforced before writing any byte to disk:
 * - Refuses absolute paths, drive prefixes, backslashes, `..` traversal, and control chars.
 * - Refuses symlinks (`'2'`), hardlinks (`'1'`), devices (`'3'`, `'4'`), FIFOs (`'6'`), and unknown entry types.
 * - Confirms every resolved destination stays strictly inside `destDir`.
 * - Enforces total extracted size and entry count caps against archive bombs.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, posix, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { RpcError } from '@ahpd/sdk';
import { INVALID_PARAMS } from './options.js';

const BLOCK_SIZE = 512;
const MAX_ENTRIES = 20_000;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;

const isGzip = (buf: Buffer): boolean => buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;

const readString = (buf: Buffer, start: number, length: number): string => {
  const slice = buf.subarray(start, start + length);
  const nul = slice.indexOf(0);
  return slice.subarray(0, nul === -1 ? slice.length : nul).toString('utf8');
};

const readOctal = (buf: Buffer, start: number, length: number): number => {
  const raw = readString(buf, start, length).trim();
  if (raw === '') return 0;
  // Handle GNU base-256 binary sizes if high bit set.
  if ((buf[start]! & 0x80) !== 0) {
    let val = 0;
    for (let i = start + 1; i < start + length; i++) {
      val = val * 256 + buf[i]!;
    }
    return val;
  }
  const parsed = Number.parseInt(raw, 8);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new RpcError(INVALID_PARAMS, `tar header has invalid octal field ${JSON.stringify(raw)}`);
  }
  return parsed;
};

const isZeroBlock = (buf: Buffer, offset: number): boolean => {
  for (let i = 0; i < BLOCK_SIZE; i++) {
    if (buf[offset + i] !== 0) return false;
  }
  return true;
};

const verifyHeaderChecksum = (buf: Buffer, offset: number): void => {
  const stored = readOctal(buf, offset + 148, 8);
  let unsignedSum = 0;
  let signedSum = 0;
  for (let i = 0; i < BLOCK_SIZE; i++) {
    const byte = i >= 148 && i < 156 ? 0x20 : buf[offset + i]!;
    unsignedSum += byte;
    signedSum += byte > 127 ? byte - 256 : byte;
  }
  if (stored !== unsignedSum && stored !== signedSum) {
    throw new RpcError(INVALID_PARAMS, 'tar archive header checksum mismatch');
  }
};

const parsePaxRecords = (data: Buffer): Record<string, string> => {
  const out: Record<string, string> = {};
  const text = data.toString('utf8');
  let pos = 0;
  while (pos < text.length) {
    const space = text.indexOf(' ', pos);
    if (space === -1) break;
    const len = Number.parseInt(text.slice(pos, space), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const rec = text.slice(space + 1, pos + len);
    const eq = rec.indexOf('=');
    if (eq !== -1) {
      out[rec.slice(0, eq)] = rec.slice(eq + 1).replace(/\n$/u, '');
    }
    pos += len;
  }
  return out;
};

/** Normalize and validate one archive member path against traversal and escape. */
export const sanitizeTarPath = (rawPath: string): string => {
  if (rawPath === '' || CONTROL_CHAR_RE.test(rawPath)) {
    throw new RpcError(INVALID_PARAMS, `tar entry path is empty or contains control characters`);
  }
  if (rawPath.includes('\\')) {
    throw new RpcError(INVALID_PARAMS, `tar entry path must not contain backslashes: ${JSON.stringify(rawPath)}`);
  }
  if (rawPath.startsWith('/') || /^[A-Za-z]:/u.test(rawPath)) {
    throw new RpcError(INVALID_PARAMS, `tar entry path must not be absolute: ${JSON.stringify(rawPath)}`);
  }
  const stripped = rawPath.replace(/^\.\//u, '').replace(/\/+$/u, '');
  if (stripped === '' || stripped === '.') return '';
  const segments = stripped.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new RpcError(INVALID_PARAMS, `tar entry path contains unsafe segment: ${JSON.stringify(rawPath)}`);
    }
  }
  const normalized = posix.normalize(stripped);
  if (normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) {
    throw new RpcError(INVALID_PARAMS, `tar entry path escapes target directory: ${JSON.stringify(rawPath)}`);
  }
  return normalized;
};

interface ParsedTarEntry {
  relPath: string;
  kind: 'file' | 'dir';
  mode: number;
  data?: Buffer;
}

/**
 * Unpack a `.tar` or `.tar.gz` buffer into `destDir`.
 * Validates every entry before writing anything to `destDir`.
 */
export function safeUntar(archive: Buffer, destDir: string): string[] {
  const tar = isGzip(archive) ? gunzipSync(archive) : archive;
  if (tar.length < BLOCK_SIZE || tar.length % BLOCK_SIZE !== 0) {
    // Allow trailing non-padded gzip streams only if length >= 512, otherwise invalid tar.
    if (tar.length < BLOCK_SIZE) {
      throw new RpcError(INVALID_PARAMS, 'archive is too short to be a valid tar file');
    }
  }

  const root = resolve(destDir);
  const rootPrefix = root.endsWith(sep) ? root : `${root}${sep}`;
  const entries: ParsedTarEntry[] = [];
  let totalBytes = 0;
  let offset = 0;
  let nextPaxPath: string | undefined;
  let nextGnuLongName: string | undefined;

  while (offset + BLOCK_SIZE <= tar.length) {
    if (isZeroBlock(tar, offset)) {
      offset += BLOCK_SIZE;
      continue;
    }
    verifyHeaderChecksum(tar, offset);

    const nameField = readString(tar, offset, 100);
    const mode = readOctal(tar, offset + 100, 8) & 0o777;
    const size = readOctal(tar, offset + 124, 12);
    const typeFlag = String.fromCharCode(tar[offset + 156]!);
    const prefix = readString(tar, offset + 345, 155);
    const dataStart = offset + BLOCK_SIZE;
    const dataEnd = dataStart + size;
    const blocks = Math.ceil(size / BLOCK_SIZE);
    offset = dataStart + blocks * BLOCK_SIZE;

    if (dataEnd > tar.length) {
      throw new RpcError(INVALID_PARAMS, 'tar archive is truncated');
    }

    // PAX extended header (`x`) or global PAX (`g`).
    if (typeFlag === 'x') {
      const pax = parsePaxRecords(tar.subarray(dataStart, dataEnd));
      if (pax['path'] !== undefined) nextPaxPath = pax['path'];
      continue;
    }
    if (typeFlag === 'g') {
      continue;
    }
    // GNU long filename (`L`).
    if (typeFlag === 'L') {
      nextGnuLongName = readString(tar, dataStart, size);
      continue;
    }

    const combinedName = nextPaxPath ?? nextGnuLongName ?? (prefix !== '' ? `${prefix}/${nameField}` : nameField);
    nextPaxPath = undefined;
    nextGnuLongName = undefined;

    if (typeFlag === '1' || typeFlag === '2') {
      throw new RpcError(INVALID_PARAMS, `tar archive contains forbidden link entry (${JSON.stringify(combinedName)})`);
    }
    if (typeFlag !== '0' && typeFlag !== '\0' && typeFlag !== '5') {
      throw new RpcError(
        INVALID_PARAMS,
        `tar archive contains unsupported entry type ${JSON.stringify(typeFlag)} (${JSON.stringify(combinedName)})`,
      );
    }

    const relPath = sanitizeTarPath(combinedName);
    if (relPath === '') continue;

    entries.push({
      relPath,
      kind: typeFlag === '5' ? 'dir' : 'file',
      mode: mode === 0 ? (typeFlag === '5' ? 0o755 : 0o644) : mode,
      ...(typeFlag === '5' ? {} : { data: tar.subarray(dataStart, dataEnd) }),
    });

    if (entries.length > MAX_ENTRIES) {
      throw new RpcError(INVALID_PARAMS, `tar archive exceeds maximum entry limit (${String(MAX_ENTRIES)})`);
    }
    totalBytes += size;
    if (totalBytes > MAX_TOTAL_BYTES) {
      throw new RpcError(INVALID_PARAMS, `tar archive exceeds maximum extracted size (${String(MAX_TOTAL_BYTES)} bytes)`);
    }
  }

  mkdirSync(root, { recursive: true, mode: 0o755 });
  const written: string[] = [];

  for (const entry of entries) {
    const target = resolve(root, entry.relPath);
    if (target !== root && !target.startsWith(rootPrefix)) {
      throw new RpcError(INVALID_PARAMS, `tar entry escapes destination: ${entry.relPath}`);
    }
    if (entry.kind === 'dir') {
      mkdirSync(target, { recursive: true, mode: entry.mode | 0o700 });
    } else {
      mkdirSync(dirname(target), { recursive: true, mode: 0o755 });
      writeFileSync(target, entry.data!, { mode: entry.mode });
      written.push(entry.relPath);
    }
  }

  return written;
}
