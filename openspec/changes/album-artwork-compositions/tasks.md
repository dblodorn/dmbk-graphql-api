# Tasks

## 1. Storage

- [x] 1.1 Add `ALBUM_ARTWORK_DB_NAME` (optional, default `dmbk-album-artwork`) to `env.ts` and `albumArtworkDb()` to `db/mongoose.ts`; verify `npm run typecheck`
- [x] 1.2 Write `lib/album-artwork/shape.ts` (limits, name rule, key builders, record `$jsonSchema`) and `models/album-artwork.ts`; verify `npm run typecheck`
- [x] 1.3 Write `scripts/album-artwork-compositions-collection.ts` (report / `--apply` / `--collection`) and the `album-artwork:collection` npm script; verify a report-only run prints what it would create, without connecting writes

## 2. Schema validation

- [x] 2.1 Add `ajv` as a production dependency, write `scripts/pull-composition-schema.ts` (`album-artwork:schema-pull`, from `../create-album-artwork/public/schemas/composition/` or a URL) and vendor `v1.json`; verify the file is copied unchanged
- [x] 2.2 Write `lib/album-artwork/schemas.ts`: compile and cache per version, and return the first error with its path or the document; verify with a script check over a valid and an invalid fixture

## 3. Repository and save flow

- [x] 3.1 Write `lib/album-artwork/repository.ts` (owner-scoped load, list by `updatedAt` keyset, create pending, set pending revision, promote, rename, delete, stale-pending cleanup) and its not-found error in `errors.ts`; verify `npm run typecheck`
- [x] 3.2 Write `lib/album-artwork/save.ts` (reserve with presigned PUTs, serialized finalize with validation and the failure rules, delete with objects); verify `npm run typecheck`

## 4. Schema

- [x] 4.1 Add `AlbumArtworkComposition` (node, signed URLs, owner loader in `context.ts`), `dmbkAlbumArtworkCompositions`, and the four mutations, reachable from `queries.ts` / `mutations.ts`; verify `npm run typecheck` and that the printed schema has the fields
- [x] 4.2 Extend `scripts/test-mutations.ts` with an album-artwork suite (reserve → PUT → finalize, invalid scene keeps the last save, superseded, other account `NOT_FOUND`, rename, delete), restoring everything; verify it typechecks (running it touches live data and needs the owner's go-ahead)

## 5. Docs and rollout

- [x] 5.1 Update `CLAUDE.md` (env, databases table, indexes, an album-artwork section, scripts); verify it reads correctly
- [ ] 5.2 Owner: grant `graphql-api` `readWrite` and `dbAdmin` on `dmbk-album-artwork` (keeping existing roles), run `npm run album-artwork:collection -- --apply`, and merge to deploy; verify `dmbkAlbumArtworkCompositions` answers on production for a signed-in client
