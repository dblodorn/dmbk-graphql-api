# Design

## Context

The client side is create-album-artwork's `save-compositions` change, whose design.md (Decisions 5–8) this follows. This API already has everything the feature reuses:
- the Space client (`lib/spaces/client.ts`) and the reserve → PUT → finalize shape of photo upload;
- `$jsonSchema` validators built from one shape module and installed by a script (chime);
- `signedIn` scopes and owner checks (LoRA);
- keyset pagination (`lib/cursor.ts`).

## Goals / Non-Goals

**Goals:** scene bytes never pass through the API; a failed save never damages the last good one; this API validates against exactly the schema the editor publishes.

**Non-Goals:** sharing or public listing; keeping old revisions; per-account quotas or rate limits (sign-in is already limited to `ALLOWED_EMAILS`); separate image assets (create-album-artwork#33).

## Decisions

- **Its own database, `dmbk-album-artwork`.** This follows one database per app and keeps the editor's records apart from photos and sound. The cost is an Atlas role grant. The configurable name (`ALBUM_ARTWORK_DB_NAME`) is optional with a default, so the deploy can't fail at startup.
- **One shape module (`lib/album-artwork/shape.ts`).** It holds the limits, the name rule and the record's `$jsonSchema`, so the script and the repository agree, as in chime. The `ready ⇒ finalized fields` rule is expressed with `oneOf` on `status`.
- **Revisioned keys.** Each save writes `<id>/<revision>.json|.webp`, and finalize swaps the record's keys only after validation. Overwriting one key would let a failed upload destroy the last good scene.
- **Ajv over the vendored JSON Schema (`lib/album-artwork/schemas/v<N>.json`).** The editor's zod schemas are the source; this repo keeps generated copies, refreshed by `scripts/pull-composition-schema.ts`, which copies from a sibling `../create-album-artwork` checkout or a URL. Duplicating zod here would drift. Fetching at runtime would make saves depend on the editor's deploy. Validators are compiled once per version and cached. Ajv is a production dependency, since production installs with `--omit=dev`.
- **Finalize runs one at a time** (an in-process queue, as photos do): a 25 MB scene and its parse fit in memory comfortably on the shared 2 GB droplet, but stacking several would not.
- **Summary as JSON text.** The schema has no JSON scalar, and the summary's shape belongs to the editor's schema, not to this API's types. `summary` is a `String` holding JSON. The database validator only checks that it's an object, because finalize already checked it strictly.
- **Listing by `updatedAt`.** `paginate` is keyed on `createdAt`. The repository keeps its own small keyset on `(updatedAt, _id)` using the same cursor encoding, with `updatedAt` in the cursor's time slot. An index on `{ ownerId: 1, status: 1, updatedAt: -1, _id: -1 }` serves it.
- **Stale pending cleanup is opportunistic.** A reserve without an id deletes that viewer's `pending` compositions older than a day, along with their objects. A reserve with an id deletes the previous pending revision's objects. No scheduled job is needed.
- **Errors.** A new `AlbumArtworkCompositionNotFoundError` maps to `NOT_FOUND`. Validation and superseded revisions reuse `InvalidInputError` (`BAD_USER_INPUT`).

## Risks / Trade-offs

- [The Atlas grant replaces roles by mistake, as on 2026-11-17] → The proposal and tasks say to check `readWrite` and `dbAdmin` on every database after granting.
- [The vendored schema lags the editor] → Unknown versions are refused with a clear message. The editor's release notes say to run the pull script and deploy first.
- [Orphaned objects from abandoned uploads] → Opportunistic cleanup on the next reserve. Any leftovers are private, under one prefix, and keyed by id, so they can be found and removed safely.
- [A large Ajv error list] → Only the first error is reported, with its instance path.

## Migration Plan

1. Merge with the collection script. In Atlas, grant `graphql-api` `readWrite` and `dbAdmin` on `dmbk-album-artwork`, then run `npm run album-artwork:collection -- --apply`.
2. Merging to `main` deploys. Nothing calls the new fields until the editor ships.
3. To roll back, revert the commit. The database and objects can stay, or be dropped by hand.
