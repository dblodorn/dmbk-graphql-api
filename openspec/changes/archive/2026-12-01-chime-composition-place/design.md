# Design

## Context

See proposal.md. The shape of a saved composition lives in one table, `src/lib/chime/shape.ts`. It feeds both the zod input check and the collection's `$jsonSchema`. The repository stores a document only on first save, and a duplicate returns the stored one.

## Decisions

- **One zod `PlaceInputSchema` in shape.ts.** It trims, drops empty parts, upper-cases the country, and transforms a place with nothing left into `undefined`. The `$jsonSchema` gains `place` as an object with `additionalProperties: false`, string parts with `maxLength: 64`, and `country` matching `^[A-Z]{2}$`. It is not required.
- **The point is stored as given, not rounded** (the user's call: rounding to 0.1° would move a small town onto its neighbor). It is the IP database's point, usually a city or town center. The zod schema requires both numbers or neither, and the `$jsonSchema` does the same with `dependencies`. It allows `double` or `int`, since the driver stores a whole number as int.
- **The place stays out of `fingerprint()`.** The repository sets `place` only on the new document. On a duplicate key, the existing document is returned untouched. That is how ownership (`creatorHash`) already works, so "first save keeps it" costs no extra code.
- **GraphQL:** a `ChimePlaceInput` input type and a `ChimePlace` object type with nullable parts. `ChimeComposition.place` resolves to null when absent.
- **No derivation here.** The API has no geolocation of its own, and the visitor's IP reaches it only for rate limits. windchime's server is trusted, through its API key, to send a place only with the visitor's yes.

## Risks / Trade-offs

- [A client with a key sends a made-up place] → Only key holders can save, and the only one is windchime, whose route sets the place from platform headers. → Accepted.
- [Validator update] → `npm run chime:collection -- --apply` (a `collMod`; needs `dbAdmin`) after the deploy. Old documents validate because `place` is optional.
