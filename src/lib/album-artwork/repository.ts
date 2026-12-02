import crypto from 'node:crypto';
import { AlbumArtworkCompositionModel, type AlbumArtworkCompositionDoc } from '../../models/album-artwork.js';
import { InvalidInputError, decodeCursor, encodeCursor, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, type PageArgs } from '../cursor.js';
import type { Viewer } from '../../auth/viewer.js';
import { STALE_PENDING_MS, type ThumbnailType } from './shape.js';

/*
 * Every album-artwork composition query and write goes through this module,
 * and ownership is decided here only (openspec/specs/album-artwork-compositions).
 * A composition is visible to the account named by its `ownerId` and to no one
 * else, admins included: for anyone else it doesn't exist. Only `ready`
 * compositions are listed or loaded.
 */

export class AlbumArtworkCompositionNotFoundError extends Error {
  constructor(id: string) {
    super(`No album-artwork composition with id: ${id}`);
    this.name = 'AlbumArtworkCompositionNotFoundError';
  }
}

const now = () => new Date().toISOString();
const newestUpdatedFirst = { updatedAt: -1, _id: -1 } as const;

/** Loader for `node` and nested fields: the viewer's own ready compositions, null for anything else. */
export async function loadCompositions(
  ids: readonly string[],
  viewer: Viewer | null,
): Promise<(AlbumArtworkCompositionDoc | null)[]> {
  if (!viewer) return ids.map(() => null);
  const docs = await AlbumArtworkCompositionModel.find({ _id: { $in: [...ids] }, ownerId: viewer.id, status: 'ready' }).lean();
  const byId = new Map(docs.map((d) => [d._id, d]));
  return ids.map((id) => byId.get(id) ?? null);
}

/** The viewer's composition in any status, or NOT_FOUND. */
export async function getOwned(viewer: Viewer, id: string): Promise<AlbumArtworkCompositionDoc> {
  const doc = await AlbumArtworkCompositionModel.findOne({ _id: id, ownerId: viewer.id }).lean();
  if (!doc) throw new AlbumArtworkCompositionNotFoundError(id);
  return doc;
}

export interface CompositionPage {
  nodes: AlbumArtworkCompositionDoc[];
  hasNextPage: boolean;
}

/** The cursor of a composition in the newest-updated-first ordering (updatedAt in the cursor's time slot). */
export const compositionCursor = (doc: { _id: string; updatedAt: string }) =>
  encodeCursor({ createdAt: doc.updatedAt, id: doc._id });

/** The viewer's ready compositions, newest updated first, keyset-paged on `(updatedAt, _id)`. */
export async function listOwned(viewer: Viewer, args: PageArgs): Promise<CompositionPage> {
  if (args.last != null || args.before != null) {
    throw new InvalidInputError('Only forward pagination (first/after) is supported.');
  }
  let limit = DEFAULT_PAGE_SIZE;
  if (args.first != null) {
    if (!Number.isInteger(args.first) || args.first < 1) throw new InvalidInputError('`first` must be a positive integer.');
    limit = Math.min(args.first, MAX_PAGE_SIZE);
  }
  const filter: Record<string, unknown> = { ownerId: viewer.id, status: 'ready' };
  if (args.after) {
    const cursor = decodeCursor(args.after);
    if (!cursor) throw new InvalidInputError('Malformed cursor.');
    filter.$or = [{ updatedAt: { $lt: cursor.createdAt } }, { updatedAt: cursor.createdAt, _id: { $lt: cursor.id } }];
  }
  const docs = await AlbumArtworkCompositionModel.find(filter).sort(newestUpdatedFirst).limit(limit + 1).lean();
  return { nodes: docs.slice(0, limit), hasNextPage: docs.length > limit };
}

/** A new pending composition owned by the viewer, with its first reserved revision. */
export async function createPending(
  viewer: Viewer,
  name: string,
  revision: string,
  thumbnailType: ThumbnailType,
): Promise<AlbumArtworkCompositionDoc> {
  const at = now();
  const doc: AlbumArtworkCompositionDoc = {
    _id: crypto.randomBytes(12).toString('hex'),
    ownerId: viewer.id,
    name,
    status: 'pending',
    createdAt: at,
    updatedAt: at,
    pendingRevision: revision,
    pendingThumbnailType: thumbnailType,
  };
  await AlbumArtworkCompositionModel.collection.insertOne(doc as never);
  return doc;
}

/** The viewer's pending compositions abandoned for longer than a day. */
export function stalePending(viewer: Viewer): Promise<AlbumArtworkCompositionDoc[]> {
  const before = new Date(Date.now() - STALE_PENDING_MS).toISOString();
  return AlbumArtworkCompositionModel.find({ ownerId: viewer.id, status: 'pending', createdAt: { $lt: before } }).lean();
}

/** Records a newly reserved revision, returning the record as it was (for the old pending revision's keys). */
export async function setPendingRevision(
  viewer: Viewer,
  id: string,
  revision: string,
  thumbnailType: ThumbnailType,
): Promise<AlbumArtworkCompositionDoc> {
  const before = await AlbumArtworkCompositionModel.findOneAndUpdate(
    { _id: id, ownerId: viewer.id },
    { $set: { pendingRevision: revision, pendingThumbnailType: thumbnailType } },
    { new: false },
  ).lean();
  if (!before) throw new AlbumArtworkCompositionNotFoundError(id);
  return before;
}

/**
 * Points the record at a validated revision, only if that revision is still
 * the pending one. Returns the updated record, or null when it was superseded.
 */
export async function promote(
  viewer: Viewer,
  id: string,
  revision: string,
  fields: Required<Pick<AlbumArtworkCompositionDoc, 'name' | 'schemaVersion' | 'sceneKey' | 'thumbnailKey' | 'byteSize' | 'summary'>>,
): Promise<AlbumArtworkCompositionDoc | null> {
  return AlbumArtworkCompositionModel.findOneAndUpdate(
    { _id: id, ownerId: viewer.id, pendingRevision: revision },
    { $set: { ...fields, revision, status: 'ready', updatedAt: now() }, $unset: { pendingRevision: 1, pendingThumbnailType: 1 } },
    { new: true },
  ).lean();
}

/** Clears a failed revision, if it is still the pending one. */
export async function clearPendingRevision(viewer: Viewer, id: string, revision: string): Promise<void> {
  await AlbumArtworkCompositionModel.updateOne(
    { _id: id, ownerId: viewer.id, pendingRevision: revision },
    { $unset: { pendingRevision: 1, pendingThumbnailType: 1 } },
  );
}

export async function rename(viewer: Viewer, id: string, name: string): Promise<AlbumArtworkCompositionDoc> {
  const doc = await AlbumArtworkCompositionModel.findOneAndUpdate(
    { _id: id, ownerId: viewer.id, status: 'ready' },
    { $set: { name, updatedAt: now() } },
    { new: true },
  ).lean();
  if (!doc) throw new AlbumArtworkCompositionNotFoundError(id);
  return doc;
}

/** Removes the record. Its stored objects are the caller's to delete (by the keys on the returned record). */
export async function remove(viewer: Viewer, id: string): Promise<AlbumArtworkCompositionDoc> {
  const doc = await AlbumArtworkCompositionModel.findOneAndDelete({ _id: id, ownerId: viewer.id }).lean();
  if (!doc) throw new AlbumArtworkCompositionNotFoundError(id);
  return doc;
}
