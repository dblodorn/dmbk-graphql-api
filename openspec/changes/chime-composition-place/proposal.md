# Proposal

## Why

windchime is adding an opt-in location to SAVE (its change `composition-location`). A visitor who agrees attaches their approximate place, the city, region and country the hosting platform guesses from their IP, to the composition, and the list shows where compositions come from. windchime's server sets the place itself; this API stores and returns it.

## What Changes

- `DmbkSoundSaveChimeCompositionInput` gains an optional `place: ChimePlaceInput` (`city`, `region`, `country`, each an optional string).
- `ChimeComposition` gains a nullable `place: ChimePlace` with the same three nullable fields.
- A follow-up adds an optional point, `latitude` and `longitude`, from the same platform headers. It is stored exactly as given, so a map of compositions over time can be drawn later. Both are required together.
- The place is checked: each part is trimmed and at most 64 characters, `country` is two letters (stored in capitals), and empty parts are dropped. A place with no parts left is stored as none. Anything else gives `BAD_USER_INPUT`.
- The place is not part of the fingerprint. Saving identical units again returns the stored composition with its place unchanged, so a place can't be added, changed or removed by saving again.
- The document and the collection validator allow an optional `place`. Documents stored before it stay valid.

## Capabilities

### New Capabilities

### Modified Capabilities
- `chime-compositions`:
  - storage allows `place`;
  - the save takes it;
  - a new requirement covers the approximate place;
  - duplicates keep the first save's place.

## Impact

- `src/lib/chime/shape.ts` (zod and `$jsonSchema`), `src/models/chime.ts`, `src/lib/chime/repository.ts`, `src/schema/types/chime.ts`, `src/schema/mutations.ts`.
- `scripts/test-mutations.ts`: the chime suite.
- `npm run chime:collection -- --apply` after the deploy, which updates the validator with a `collMod`.
- The schema gains only optional and nullable fields, so existing clients are unaffected.
- Archiving waits for #55 (the `chime-compositions` spec it syncs).
