import crypto from 'node:crypto';
import type { Viewer } from '../../auth/viewer.js';
import type { AlbumArtworkCompositionDoc } from '../../models/album-artwork.js';
import { InvalidInputError } from '../cursor.js';
import { deleteObject, getObject, getObjectHead, headObject, presignDownload, presignPut } from '../spaces/client.js';
import {
  clearPendingRevision,
  createPending,
  getOwned,
  promote,
  remove,
  setPendingRevision,
  stalePending,
} from './repository.js';
import { checkComposition } from './schemas.js';
import {
  MAX_SCENE_BYTES,
  MAX_THUMBNAIL_BYTES,
  NameSchema,
  SCENE_URL_TTL_SECONDS,
  THUMBNAIL_URL_TTL_SECONDS,
  type ThumbnailType,
  isThumbnailType,
  sceneKey,
  thumbnailKey,
} from './shape.js';

/*
 * The save flow: reserve → the client PUTs the scene and thumbnail straight to
 * the Space → finalize, plus delete. Each save is a new revision with its own
 * keys, and the record moves to it only after it validates, so a failed or
 * abandoned save never touches the last good one. Deletes name exact keys,
 * never a prefix: the Space is shared with other apps.
 */

const deleteKeys = (keys: readonly (string | undefined)[]) =>
  Promise.all(keys.filter((k): k is string => Boolean(k)).map((k) => deleteObject(k)));

/** A pending revision's keys, from the record. */
const pendingKeys = (doc: Pick<AlbumArtworkCompositionDoc, '_id' | 'pendingRevision' | 'pendingThumbnailType'>) =>
  doc.pendingRevision && doc.pendingThumbnailType
    ? [sceneKey(doc._id, doc.pendingRevision), thumbnailKey(doc._id, doc.pendingRevision, doc.pendingThumbnailType)]
    : [];

function checkSize(value: number, max: number, what: string): void {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new InvalidInputError(`${what} must be between 1 and ${max} bytes.`);
  }
}

function checkName(name: string): string {
  const parsed = NameSchema.safeParse(name);
  if (!parsed.success) throw new InvalidInputError(parsed.error.issues[0].message);
  return parsed.data;
}

export interface Reservation {
  composition: AlbumArtworkCompositionDoc;
  revision: string;
  sceneUploadUrl: string;
  thumbnailUploadUrl: string;
}

/**
 * Reserve a revision. Without `id`, a new pending composition (Save as…);
 * with it, a new revision of one the viewer owns (Save). Any earlier pending
 * revision's objects are deleted, and so are the viewer's new compositions
 * abandoned for over a day.
 */
export async function reserveSave(
  viewer: Viewer,
  input: { id?: string | null; name: string; byteSize: number; thumbnailByteSize: number; thumbnailType?: string | null },
): Promise<Reservation> {
  checkSize(input.byteSize, MAX_SCENE_BYTES, 'byteSize');
  checkSize(input.thumbnailByteSize, MAX_THUMBNAIL_BYTES, 'thumbnailByteSize');
  const name = checkName(input.name);
  const type = input.thumbnailType ?? 'image/webp';
  if (!isThumbnailType(type)) throw new InvalidInputError('thumbnailType must be image/webp or image/jpeg.');
  const revision = crypto.randomUUID();

  let composition: AlbumArtworkCompositionDoc;
  if (input.id) {
    const before = await setPendingRevision(viewer, input.id, revision, type);
    await deleteKeys(pendingKeys(before));
    composition = { ...before, pendingRevision: revision, pendingThumbnailType: type };
  } else {
    for (const stale of await stalePending(viewer)) {
      await remove(viewer, stale._id).catch(() => undefined);
      await deleteKeys(pendingKeys(stale));
    }
    composition = await createPending(viewer, name, revision, type);
  }

  const [sceneUploadUrl, thumbnailUploadUrl] = await Promise.all([
    presignPut(sceneKey(composition._id, revision), 'application/json'),
    presignPut(thumbnailKey(composition._id, revision, type), type),
  ]);
  return { composition, revision, sceneUploadUrl, thumbnailUploadUrl };
}

// One finalize at a time: each holds a scene of up to 25 MB and its parse in
// memory, and the whole API shares one 2 GB droplet.
let finalizeQueue: Promise<unknown> = Promise.resolve();

function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = finalizeQueue.then(fn, fn);
  finalizeQueue = run.catch(() => undefined);
  return run;
}

/** Whether the bytes are what the thumbnail was declared as. */
const MATCHES: Record<ThumbnailType, (head: Buffer) => boolean> = {
  'image/webp': (head) => head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP',
  'image/jpeg': (head) => head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff,
};

type Inspection =
  | { problem: string }
  | { value: { schemaVersion: number; name: string; summary: Record<string, unknown>; byteSize: number } };

/** Reads the uploaded revision back and checks it; the problem as a message, or what finalize records. */
async function inspectRevision(id: string, revision: string, type: ThumbnailType): Promise<Inspection> {
  const scene = await headObject(sceneKey(id, revision));
  if (!scene) return { problem: 'The scene was never uploaded.' };
  if (scene.size > MAX_SCENE_BYTES) return { problem: `The scene is larger than ${MAX_SCENE_BYTES} bytes.` };
  const thumbnail = await headObject(thumbnailKey(id, revision, type));
  if (!thumbnail) return { problem: 'The thumbnail was never uploaded.' };
  if (thumbnail.size > MAX_THUMBNAIL_BYTES) return { problem: `The thumbnail is larger than ${MAX_THUMBNAIL_BYTES} bytes.` };
  if (!MATCHES[type](await getObjectHead(thumbnailKey(id, revision, type), 12))) {
    return { problem: `The thumbnail is not ${type === 'image/webp' ? 'a WebP' : 'a JPEG'} image.` };
  }

  let document: unknown;
  try {
    document = JSON.parse((await getObject(sceneKey(id, revision))).toString('utf8'));
  } catch {
    return { problem: 'The scene is not JSON.' };
  }
  const checked = checkComposition(document);
  if (!checked.ok) return { problem: checked.problem };
  return { value: { ...checked.value, byteSize: scene.size } };
}

/**
 * Finalize the pending revision: validate what was uploaded, move the record
 * to it, and delete the previous revision's objects. On any failure the new
 * objects are deleted, the record keeps its last good revision, and a
 * composition that never had one is deleted.
 */
export function finalizeSave(viewer: Viewer, input: { id: string; revision: string }): Promise<AlbumArtworkCompositionDoc> {
  return serialized(async () => {
    const doc = await getOwned(viewer, input.id);
    if (doc.pendingRevision !== input.revision || !doc.pendingThumbnailType) {
      throw new InvalidInputError('This save was superseded by a newer one. Try saving again.');
    }
    const type = doc.pendingThumbnailType;

    const fail = async (problem: string): Promise<never> => {
      await deleteKeys(pendingKeys(doc));
      if (doc.status === 'pending') await remove(viewer, doc._id).catch(() => undefined);
      else await clearPendingRevision(viewer, doc._id, input.revision);
      throw new InvalidInputError(problem);
    };

    let inspected: Inspection;
    try {
      inspected = await inspectRevision(doc._id, input.revision, type);
    } catch (error) {
      console.error('[album-artwork] finalize read failed', error);
      return fail('The upload could not be read back. Try saving again.');
    }
    if ('problem' in inspected) return fail(inspected.problem);

    const { schemaVersion, name, summary, byteSize } = inspected.value;
    const promoted = await promote(viewer, doc._id, input.revision, {
      name,
      schemaVersion,
      summary,
      byteSize,
      sceneKey: sceneKey(doc._id, input.revision),
      thumbnailKey: thumbnailKey(doc._id, input.revision, type),
    });
    if (!promoted) {
      await deleteKeys(pendingKeys(doc));
      throw new InvalidInputError('This save was superseded by a newer one. Try saving again.');
    }
    if (doc.sceneKey && doc.sceneKey !== promoted.sceneKey) await deleteKeys([doc.sceneKey, doc.thumbnailKey]);
    return promoted;
  });
}

/** Deletes a composition the viewer owns, with its current and pending objects. */
export async function deleteComposition(viewer: Viewer, id: string): Promise<string> {
  const doc = await remove(viewer, id);
  await deleteKeys([doc.sceneKey, doc.thumbnailKey, ...pendingKeys(doc)]).catch((error) => {
    console.error('[album-artwork] objects left after delete', doc._id, error);
  });
  return doc._id;
}

export const sceneUrl = (doc: AlbumArtworkCompositionDoc) =>
  doc.sceneKey ? presignDownload(doc.sceneKey, SCENE_URL_TTL_SECONDS) : null;

export const thumbnailUrl = (doc: AlbumArtworkCompositionDoc) =>
  doc.thumbnailKey ? presignDownload(doc.thumbnailKey, THUMBNAIL_URL_TTL_SECONDS) : null;
