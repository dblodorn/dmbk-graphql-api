import { z } from 'zod';

/*
 * The one definition of a saved album-artwork composition record
 * (openspec/specs/album-artwork-compositions). The scene itself lives in the
 * Space and is checked against the editor's published JSON Schema
 * (`schemas.ts`); this module covers the record: limits, the name rule, the
 * storage keys, and the `$jsonSchema` that
 * `scripts/album-artwork-compositions-collection.ts` installs, so MongoDB
 * refuses what the API would.
 */

export const MAX_SCENE_BYTES = 25 * 1024 * 1024;
export const MAX_THUMBNAIL_BYTES = 256 * 1024;
export const NAME_MAX = 80;
/** A pending composition older than this is abandoned; the owner's next new save removes it. */
export const STALE_PENDING_MS = 24 * 60 * 60 * 1000;
export const SCENE_URL_TTL_SECONDS = 5 * 60;
export const THUMBNAIL_URL_TTL_SECONDS = 10 * 60;

/** Everything compositions store in the shared Space sits under this prefix. */
export const COMPOSITIONS_PREFIX = 'album-artwork/compositions';

export const ID_PATTERN = /^[0-9a-f]{24}$/;
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO = '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?Z$';

export const NameSchema = z.string().trim().min(1, 'A name can’t be empty.').max(NAME_MAX, `A name is at most ${NAME_MAX} characters.`);

/** Thumbnail formats: WebP, or JPEG from browsers that can't encode WebP (Safari). The artboard is opaque. */
export const THUMBNAIL_TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg' } as const;
export type ThumbnailType = keyof typeof THUMBNAIL_TYPES;
export const isThumbnailType = (value: unknown): value is ThumbnailType =>
  typeof value === 'string' && Object.hasOwn(THUMBNAIL_TYPES, value);

/**
 * Keys come from the record's id, a server-made revision and a validated
 * content type, never from anything the client names.
 */
export const sceneKey = (id: string, revision: string) => `${COMPOSITIONS_PREFIX}/${id}/${revision}.json`;
export const thumbnailKey = (id: string, revision: string, type: ThumbnailType) =>
  `${COMPOSITIONS_PREFIX}/${id}/${revision}.${THUMBNAIL_TYPES[type]}`;

const keyPattern = (extension: string) => `^${COMPOSITIONS_PREFIX}/[0-9a-f]{24}/[0-9a-f-]{36}\\.${extension}$`;

/** The fields a finalized revision sets, together. */
const FINALIZED = ['schemaVersion', 'revision', 'sceneKey', 'thumbnailKey', 'byteSize', 'summary'] as const;

/** The collection validator: every field typed, nothing else allowed, and a `ready` record has a finalized revision. */
export function compositionJsonSchema(): Record<string, unknown> {
  return {
    bsonType: 'object',
    additionalProperties: false,
    required: ['_id', 'ownerId', 'name', 'status', 'createdAt', 'updatedAt'],
    properties: {
      _id: { bsonType: 'string', pattern: ID_PATTERN.source },
      ownerId: { bsonType: 'string', minLength: 1, maxLength: 128 },
      name: { bsonType: 'string', minLength: 1, maxLength: NAME_MAX },
      status: { bsonType: 'string', enum: ['pending', 'ready'] },
      createdAt: { bsonType: 'string', pattern: ISO },
      updatedAt: { bsonType: 'string', pattern: ISO },
      pendingRevision: { bsonType: 'string', pattern: UUID_PATTERN.source },
      pendingThumbnailType: { bsonType: 'string', enum: Object.keys(THUMBNAIL_TYPES) },
      schemaVersion: { bsonType: 'int', minimum: 1 },
      revision: { bsonType: 'string', pattern: UUID_PATTERN.source },
      sceneKey: { bsonType: 'string', pattern: keyPattern('json') },
      thumbnailKey: { bsonType: 'string', pattern: keyPattern('(webp|jpg)') },
      byteSize: { bsonType: ['int', 'long'], minimum: 1, maximum: MAX_SCENE_BYTES },
      // Checked strictly against the editor's schema at finalize; here only its shape.
      summary: { bsonType: 'object' },
    },
    // A pending revision always records its thumbnail format.
    dependencies: { pendingRevision: ['pendingThumbnailType'], pendingThumbnailType: ['pendingRevision'] },
    // All of a finalized revision's fields, or none of them; `ready` needs them.
    oneOf: [
      { properties: { status: { enum: ['pending'] } }, not: { anyOf: FINALIZED.map((f) => ({ required: [f] })) } },
      { required: [...FINALIZED] },
    ],
  };
}
