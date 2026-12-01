# Tasks

## 1. Shape and storage

- [x] 1.1 Add `PlaceInputSchema` and `place` to `compositionJsonSchema()` in `src/lib/chime/shape.ts`, and the field to the model. Verify with `npm run typecheck`.
- [x] 1.2 Make `saveComposition` take the parsed place and store it only on a new document. Leave the fingerprint unchanged. Verify with `npm run typecheck`.

## 2. Schema

- [x] 2.1 Add the `ChimePlaceInput` and `ChimePlace` types, `place` on the save input, and `ChimeComposition.place`. Verify that `npm run typecheck` passes and that the printed schema shows them.

## 3. Checks

- [x] 3.1 Add place cases to the chime suite in `scripts/test-mutations.ts`:
  - trimmed and upper-cased;
  - country only;
  - empty becomes null;
  - 65 characters and `USA` refused;
  - a duplicate keeps the first place, either way round;
  - older compositions return null.

  Verify that they pass against a local server.
- [x] 3.2 Validate the new `$jsonSchema` on a throwaway copy (`npm run chime:collection -- --collection <copy> --apply`): existing documents still validate, and a malformed place is refused. Verify from the script's output.
- [x] 3.3 After merge and deploy, run `npm run chime:collection -- --apply`, and check that the live schema has `place`.

## 4. Coordinates (follow-up)

- [x] 4.1 Add `latitude` and `longitude` (both or neither, in range, not rounded) to `PlaceInputSchema`, the `$jsonSchema`, the model and the GraphQL types. Verify that `npm run typecheck` passes, and check the zod cases with a script.
- [x] 4.2 Check the validator on a throwaway copy. Verify from the output: all live documents still validate; a lone latitude, an out-of-range value and string values are refused; a whole-number point is accepted.
- [x] 4.3 Add point cases to the chime suite: kept exactly, a lone latitude refused, latitude 91 refused. Apply the validator to `dmbk-sound`, and verify that `npm run test:mutations` passes the place checks against a local server.
