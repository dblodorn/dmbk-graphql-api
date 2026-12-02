import { Schema } from 'mongoose';
import { albumArtworkDb } from '../db/mongoose.js';

/*
 * Compositions saved from the album-artwork editor, in
 * `dmbk-album-artwork.compositions`, which this API owns and only it writes
 * (openspec/specs/album-artwork-compositions). The collection's `$jsonSchema`
 * validator (`lib/album-artwork/shape.ts`, installed by
 * `scripts/album-artwork-compositions-collection.ts`) is the real schema; this
 * model only mirrors it. String `_id`s, ISO-8601 strings, no `__v`.
 */

export interface AlbumArtworkCompositionDoc {
  _id: string;
  /** The owning account's user id. */
  ownerId: string;
  name: string;
  /** `pending` until its first revision is finalized; never listed. */
  status: 'pending' | 'ready';
  createdAt: string;
  updatedAt: string;
  /** A reserved revision not yet finalized. */
  pendingRevision?: string;
  /** The reserved revision's thumbnail format (set with `pendingRevision`). */
  pendingThumbnailType?: 'image/webp' | 'image/jpeg';
  // The finalized revision: all present together, required when ready.
  schemaVersion?: number;
  revision?: string;
  sceneKey?: string;
  thumbnailKey?: string;
  byteSize?: number;
  /** The editor's machine-readable summary, as validated at finalize. */
  summary?: Record<string, unknown>;
}

const compositionSchema = new Schema<AlbumArtworkCompositionDoc>(
  {
    _id: { type: String, required: true },
    ownerId: { type: String, required: true },
    name: { type: String, required: true },
    status: { type: String, required: true },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
    pendingRevision: String,
    pendingThumbnailType: String,
    schemaVersion: Number,
    revision: String,
    sceneKey: String,
    thumbnailKey: String,
    byteSize: Number,
    summary: { type: Schema.Types.Mixed, default: undefined },
  },
  { versionKey: false, timestamps: false, strict: true, minimize: false, collection: 'compositions' },
);

export const AlbumArtworkCompositionModel = albumArtworkDb().model<AlbumArtworkCompositionDoc>(
  'AlbumArtworkComposition',
  compositionSchema,
);
