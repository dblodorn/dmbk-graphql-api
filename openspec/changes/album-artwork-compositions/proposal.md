# Proposal

## Why

create-album-artwork (album-artwork editor) is adding Save / Save as… / Open… so a signed-in person's artwork files follow them across devices and can be reused as templates (its change `save-compositions`). This API owns the accounts and the shared Space, so it should own the saved compositions too: who owns each one, where its scene is stored, and the check that a stored scene is a valid composition.

## What Changes

- A new database `dmbk-album-artwork` (configurable as `ALBUM_ARTWORK_DB_NAME`) with a `compositions` collection that this API owns. It has a strict `$jsonSchema` validator and owner-scoped indexes, installed by a new collection script.
- The scene JSON is stored as a private object in the shared Space under `album-artwork/compositions/<id>/<revision>.json`, with a WebP thumbnail beside it. The bytes go from the client straight to storage through presigned PUTs (reserve → upload → finalize, as photo upload does), never through the API.
- Finalize reads the scene back and validates it against the editor's published composition JSON Schema, vendored into this repo per schema version. It records the composition's name, schema version and summary from the validated document. A failed finalize leaves the composition's last good revision untouched.
- New owner-scoped fields, all `signedIn`:
  - query `dmbkAlbumArtworkCompositions` (the viewer's own, newest updated first), with an `AlbumArtworkComposition` node that has short-lived read URLs for the scene and thumbnail;
  - mutations `dmbkAlbumArtworkReserveCompositionSave`, `dmbkAlbumArtworkFinalizeCompositionSave`, `dmbkAlbumArtworkRenameComposition` and `dmbkAlbumArtworkDeleteComposition`.
- A new production dependency for JSON Schema validation (Ajv).

## Capabilities

### New Capabilities
- `album-artwork-compositions`: storage, validator, the reserve/finalize save, listing, reading, renaming and deleting saved album-artwork compositions, scoped to their owner.

### Modified Capabilities
- `graphql-schema-naming`: adds `dmbkAlbumArtwork` as the prefix for `dmbk-album-artwork`.

## Impact

- **Code:** `src/models/album-artwork.ts`, `src/lib/album-artwork/` (shape, repository, save, schemas), `src/schema/types/album-artwork.ts`, query and mutation registrations, a context loader, `errors.ts` codes, `env.ts` (`ALBUM_ARTWORK_DB_NAME`, optional with a default), and `scripts/album-artwork-compositions-collection.ts` plus `scripts/pull-composition-schema.ts`.
- **Atlas:** the `graphql-api` user needs `readWrite` and `dbAdmin` on `dmbk-album-artwork`. When granting them, check that its existing roles are kept.
- **Space:** a new private prefix `album-artwork/compositions/`. The client's direct PUTs need its origins allowed in the bucket's CORS rules; that is done on the client's side.
- **Clients:** additive schema only. `dmbk-photo`'s checked-in schema copy goes stale but nothing breaks.
