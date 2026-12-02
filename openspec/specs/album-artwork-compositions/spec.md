# album-artwork-compositions Specification

## Purpose

How compositions made in the album-artwork editor (create-album-artwork) are saved to the signed-in account that made them: the record in `dmbk-album-artwork.compositions`, the scene stored privately in the shared Space, validation against the editor's published composition schema, and owner-only listing, reading, renaming and deleting.

## Requirements

### Requirement: Composition storage
Compositions SHALL be stored in the `compositions` collection of the `dmbk-album-artwork` database (name configurable), and this API SHALL be its owner and only writer. Each document SHALL hold exactly:
- `_id`: 24 lowercase hex characters, assigned by the API;
- `ownerId`: the owning account's id;
- `name`: 1–80 characters;
- `status`: `pending` or `ready`;
- `createdAt`, `updatedAt`: ISO-8601 strings.

It MAY also hold:
- `pendingRevision`: a UUID, always with `pendingThumbnailType` (`image/webp` or `image/jpeg`);
- the fields set once a revision is finalized, all present together and required when `status` is `ready`:
  - `schemaVersion`: a positive integer;
  - `revision`: a UUID;
  - `sceneKey`, `thumbnailKey`: under `album-artwork/compositions/<_id>/`, the thumbnail ending `.webp` or `.jpg`;
  - `byteSize`: a positive integer;
  - `summary`: an object.

The collection SHALL carry a strict database-level validator with the error action that enforces these types and refuses any other field. The scene and thumbnail SHALL be stored as private objects (never public-read) at `album-artwork/compositions/<_id>/<revision>.json` and `album-artwork/compositions/<_id>/<revision>.webp` (or `.jpg` for a JPEG thumbnail, from browsers that can't encode WebP). Deletes SHALL name exact keys recorded on the document, never a prefix.

#### Scenario: Database refuses an extra field
- **WHEN** any client inserts a composition document with a field not listed above
- **THEN** MongoDB rejects the write

#### Scenario: Ready without a scene
- **WHEN** any client writes a document with `status: "ready"` and no `sceneKey`
- **THEN** MongoDB rejects the write

### Requirement: Owner-only access
Every composition field and mutation SHALL require a signed-in session (`signedIn`). A composition SHALL be visible and changeable only by the account named by its `ownerId`; for anyone else it SHALL behave exactly as if it didn't exist (`NOT_FOUND`, and `null` from `node`). Admins SHALL get no access to other accounts' compositions. Only `ready` compositions SHALL be listed or returned by `node`.

#### Scenario: Another account's composition
- **WHEN** account B asks `node(id)` for account A's composition, or calls rename or delete on it
- **THEN** `node` returns null, and the mutations fail with `NOT_FOUND`

#### Scenario: Signed out
- **WHEN** a request without a session queries `dmbkAlbumArtworkCompositions`
- **THEN** it fails as not authorized, and nothing is read

### Requirement: Reserve a save
`dmbkAlbumArtworkReserveCompositionSave(input: { id?, name, byteSize, thumbnailByteSize, thumbnailType? })` SHALL refuse:
- a `byteSize` that isn't an integer from 1 to 25 MB;
- a `thumbnailByteSize` that isn't an integer from 1 to 256 KB;
- a name that is empty after trimming or longer than 80 characters;
- a `thumbnailType` other than `image/webp` (the default) or `image/jpeg`.

Each refusal SHALL fail with `BAD_USER_INPUT`. Then:
- **Without `id`** (a new composition): it SHALL create a `pending` composition owned by the viewer, named `name`. First it SHALL delete the viewer's own `pending` compositions created more than a day ago, together with their objects.
- **With `id`**: the composition SHALL exist and be owned by the viewer, or the reserve SHALL fail with `NOT_FOUND`. If it already has a `pendingRevision`, the objects for that revision SHALL be deleted.

In both cases it SHALL record a new `pendingRevision` with its thumbnail type. It SHALL return the composition's id, the revision, and two presigned PUT URLs, valid for 15 minutes: one for the scene key with content type `application/json`, one for the thumbnail key with the reserved thumbnail type. Each URL SHALL grant writing only that one key.

#### Scenario: New composition
- **WHEN** a signed-in client reserves without an id, with name "Night Drive" and a 6 MB byte size
- **THEN** a pending composition owned by the viewer exists, and the response holds its id, a revision and two upload URLs

#### Scenario: Too large
- **WHEN** a reserve gives `byteSize` 30 MB
- **THEN** it fails with `BAD_USER_INPUT`, and nothing is created

### Requirement: Finalize a save
`dmbkAlbumArtworkFinalizeCompositionSave(input: { id, revision })` SHALL accept only the composition's current `pendingRevision`, owned by the viewer. An older or unknown revision SHALL fail with `BAD_USER_INPUT` ("superseded"), and a composition the viewer doesn't own SHALL fail with `NOT_FOUND`. It SHALL then:
- check that the scene object exists, is at most 25 MB and parses as JSON;
- validate it against the vendored JSON Schema for its `schemaVersion`, refusing an unknown version;
- check that the thumbnail exists, is at most 256 KB and is, by its bytes, the type it was reserved as.

On success it SHALL record the revision's keys, `byteSize`, `schemaVersion`, and the `name` and `summary` read from the validated document. It SHALL set `status: ready` and `updatedAt`, clear `pendingRevision`, and then delete the previous revision's objects. It SHALL return the composition.

On any failure it SHALL delete the new revision's objects, clear `pendingRevision`, leave the previous revision and every recorded field unchanged, and fail with `BAD_USER_INPUT` and a message naming the problem (the validator's first error, with its path). A new composition whose first finalize fails SHALL be deleted.

#### Scenario: Valid scene
- **WHEN** the client has uploaded a valid scene and thumbnail and finalizes the pending revision
- **THEN** the composition is `ready` with the document's name, schema version and summary, and the previous revision's objects are gone

#### Scenario: Invalid scene keeps the last save
- **WHEN** a ready composition is reserved again and the uploaded scene fails validation
- **THEN** finalize fails with `BAD_USER_INPUT` naming the problem, the new objects are deleted, and the composition still serves its previous scene

#### Scenario: Nothing uploaded
- **WHEN** finalize is called before the scene was uploaded
- **THEN** it fails with `BAD_USER_INPUT`, and a new composition is deleted

#### Scenario: Superseded
- **WHEN** a composition is reserved twice and the first revision is finalized
- **THEN** that finalize fails as superseded, and the second revision can still be finalized

### Requirement: List and read compositions
`dmbkAlbumArtworkCompositions(first, after)` SHALL return the viewer's `ready` compositions as a forward-only connection, newest `updatedAt` first. An `AlbumArtworkComposition` node SHALL expose `id`, `name`, `schemaVersion`, `byteSize`, `summary` (the stored object, as JSON text), `createdAt`, `updatedAt`, `thumbnailUrl` (a presigned GET valid for 10 minutes) and `sceneUrl` (a presigned GET valid for 5 minutes). It SHALL never expose storage keys, `ownerId` or `pendingRevision`.

#### Scenario: Newest updated first
- **WHEN** the viewer saved "A", then "B", then saved "A" again
- **THEN** the list is "A", "B"

#### Scenario: Read the scene
- **WHEN** the owner fetches a composition's `sceneUrl` within five minutes
- **THEN** the URL returns the stored scene JSON

### Requirement: Rename and delete
`dmbkAlbumArtworkRenameComposition(input: { id, name })` SHALL set the name of a `ready` composition the viewer owns (1–80 characters after trimming) and set `updatedAt`. The stored scene keeps its own name until the next save. `dmbkAlbumArtworkDeleteComposition(input: { id })` SHALL delete a composition the viewer owns, together with its current and pending objects, and return its id. Both SHALL fail with `NOT_FOUND` for a composition the viewer doesn't own.

#### Scenario: Delete
- **WHEN** the owner deletes a composition
- **THEN** it is gone from the list and `node`, and its objects are removed from storage

### Requirement: Vendored composition schema
The JSON Schemas used at finalize SHALL be copies of the editor's published `schemas/composition/v<N>.json`, one file per version, refreshed by a script that copies them from the editor. A version without a vendored copy SHALL be refused at finalize as unsupported.

#### Scenario: Newer version than vendored
- **WHEN** a client finalizes a scene whose `schemaVersion` has no vendored schema
- **THEN** finalize fails with `BAD_USER_INPUT` saying the version is unsupported, and nothing changes
