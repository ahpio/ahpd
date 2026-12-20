import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ResourceProvider } from '@ahpd/sdk';

export const MEDIA_SCHEME = 'messaging-media';

export interface StoredMediaMeta {
  id: string;
  mime: string;
  filename?: string;
  size: number;
  conversationId?: string;
  createdAt: string;
}

export interface MediaStore {
  save(params: {
    bytes: Uint8Array;
    mime: string;
    filename?: string;
    conversationId?: string;
  }): Promise<StoredMediaMeta>;
  read(id: string): Promise<{ meta: StoredMediaMeta; bytes: Uint8Array } | undefined>;
}

const SAFE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'application/pdf': 'pdf',
};

export function extensionForMime(mime: string): string {
  const base = (mime.split(';')[0] ?? '').trim().toLowerCase();
  return EXT_BY_MIME[base] ?? 'bin';
}

/** Build a canonical `messaging-media://<id>/<filename>` URI with an extension so clients sniff its media type. */
export function mediaUriOf(id: string, mime: string, filename?: string): string {
  const rawName = (filename ?? '').trim().replace(/[^a-z0-9._-]/gi, '_');
  const safeName = rawName !== '' && rawName.includes('.')
    ? rawName
    : `${rawName || id}.${extensionForMime(mime)}`;
  return `${MEDIA_SCHEME}://${id}/${safeName}`;
}

/** Extract the stored media id from `messaging-media://<id>` or `messaging-media://<id>/<filename>`. */
export function mediaIdFromUri(uri: string): string | undefined {
  const stripped = uri.replace(/^messaging-media:\/\//i, '').split(/[?#]/)[0] ?? '';
  const id = stripped.split('/')[0] ?? '';
  return SAFE_ID.test(id) ? id : undefined;
}

/** Stores inbound/outbound messaging media binaries under `<configDir>/messaging-media/`. */
export function createMediaStore(dir: string): MediaStore {
  return {
    save: async ({ bytes, mime, filename, conversationId }) => {
      await mkdir(dir, { recursive: true });
      const id = `med-${randomUUID().slice(0, 12)}`;
      const meta: StoredMediaMeta = {
        id,
        mime: mime || 'application/octet-stream',
        ...(filename === undefined || filename === '' ? {} : { filename }),
        size: bytes.byteLength,
        ...(conversationId === undefined ? {} : { conversationId }),
        createdAt: new Date().toISOString(),
      };
      await writeFile(join(dir, `${id}.bin`), bytes);
      await writeFile(join(dir, `${id}.json`), JSON.stringify(meta, null, 2), 'utf8');
      return meta;
    },

    read: async (id) => {
      if (!SAFE_ID.test(id)) return undefined;
      try {
        const [rawMeta, bytes] = await Promise.all([
          readFile(join(dir, `${id}.json`), 'utf8'),
          readFile(join(dir, `${id}.bin`)),
        ]);
        const meta = JSON.parse(rawMeta) as StoredMediaMeta;
        return { meta, bytes };
      }
      catch {
        return undefined;
      }
    },
  };
}

/** Read-only AHP `ResourceProvider` serving `messaging-media://<id>/<filename>` to AHP sessions and Inbox. */
export function mediaResourceProvider(store: MediaStore): ResourceProvider {
  return {
    describe: () => ({
      title: 'Messaging Media',
      description: 'Images, audio, video, and files exchanged over bridged messaging conversations.',
    }),
    read: async (uri) => {
      const id = mediaIdFromUri(uri);
      if (id === undefined) throw new Error(`Invalid messaging media URI: ${uri}`);
      const found = await store.read(id);
      if (found === undefined) throw new Error(`Messaging media ${id} not found`);
      return {
        data: Buffer.from(found.bytes).toString('base64'),
        encoding: 'base64',
        contentType: found.meta.mime,
        size: found.meta.size,
      };
    },
    resolve: async (uri) => {
      const id = mediaIdFromUri(uri);
      if (id === undefined) throw new Error(`Invalid messaging media URI: ${uri}`);
      const found = await store.read(id);
      if (found === undefined) throw new Error(`Messaging media ${id} not found`);
      return {
        uri: mediaUriOf(found.meta.id, found.meta.mime, found.meta.filename),
        type: 'file',
        size: found.meta.size,
        ctime: found.meta.createdAt,
        mtime: found.meta.createdAt,
      };
    },
  };
}
