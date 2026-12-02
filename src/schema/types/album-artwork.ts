import { builder } from '../builder.js';
import type { AlbumArtworkCompositionDoc } from '../../models/album-artwork.js';
import { MAX_SCENE_BYTES, NAME_MAX, SCENE_URL_TTL_SECONDS, THUMBNAIL_URL_TTL_SECONDS } from '../../lib/album-artwork/shape.js';
import { compositionCursor } from '../../lib/album-artwork/repository.js';
import { sceneUrl, thumbnailUrl } from '../../lib/album-artwork/save.js';

/*
 * Compositions saved from the album-artwork editor
 * (openspec/specs/album-artwork-compositions). Owner-only: the loader returns
 * null for anyone else's, so `node` and every field here only ever see the
 * viewer's own. Storage keys, the owner and pending revisions are never exposed.
 */

export const AlbumArtworkCompositionRef = builder.objectRef<AlbumArtworkCompositionDoc>('AlbumArtworkComposition');

builder.node(AlbumArtworkCompositionRef, {
  description: `An artwork file saved from the album-artwork editor by the signed-in account. Visible to its owner only.`,
  id: { resolve: (c) => c._id },
  isTypeOf: (value) => typeof value === 'object' && value !== null && 'ownerId' in value && 'status' in value,
  loadMany: (ids, context) => Promise.all(ids.map((id) => context.albumArtworkCompositionLoader.load(id))),
  fields: (t) => ({
    name: t.exposeString('name', { description: `1–${NAME_MAX} characters.` }),
    schemaVersion: t.int({ description: 'The composition schema version its scene follows.', resolve: (c) => c.schemaVersion ?? 0 }),
    byteSize: t.int({ description: `Size of the stored scene JSON in bytes; at most ${MAX_SCENE_BYTES}.`, resolve: (c) => c.byteSize ?? 0 }),
    summary: t.string({
      description: "The editor's machine-readable summary of the scene (layers, text, fonts, colours, effects), as JSON text.",
      resolve: (c) => JSON.stringify(c.summary ?? {}),
    }),
    createdAt: t.exposeString('createdAt', { description: 'ISO-8601.' }),
    updatedAt: t.exposeString('updatedAt', { description: 'ISO-8601; the last save or rename.' }),
    sceneUrl: t.string({
      description: `GET the scene (the composition document, JSON) here. Expires after ${SCENE_URL_TTL_SECONDS / 60} minutes.`,
      resolve: async (c) => (await sceneUrl(c)) ?? '',
    }),
    thumbnailUrl: t.string({
      nullable: true,
      description: `A small WebP or JPEG of the artboard. Expires after ${THUMBNAIL_URL_TTL_SECONDS / 60} minutes.`,
      resolve: (c) => thumbnailUrl(c),
    }),
  }),
});

/** An edge outside any connection, so a client can prepend a saved composition. */
export const AlbumArtworkCompositionEdgeRef = builder
  .objectRef<AlbumArtworkCompositionDoc>('DmbkAlbumArtworkCompositionEdge')
  .implement({
    description: 'A composition with its cursor in the `dmbkAlbumArtworkCompositions` ordering.',
    fields: (t) => ({
      cursor: t.string({ resolve: (c) => compositionCursor(c) }),
      node: t.field({ type: AlbumArtworkCompositionRef, resolve: (c) => c }),
    }),
  });
