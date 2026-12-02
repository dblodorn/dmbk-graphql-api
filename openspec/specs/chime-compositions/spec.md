# chime-compositions Specification

## Purpose
How compositions made in windchime (the Chime player at chime.dmbk.io) are saved anonymously to `dmbk-sound.chime_compositions`, validated strictly, given a title derived from their contents, listed publicly for anyone to load, and hidden by an admin when needed.

## Requirements

### Requirement: Composition storage
Compositions SHALL be stored in the `chime_compositions` collection of the `dmbk-sound` database, and this API SHALL be the collection's owner and only writer. Each document SHALL hold exactly these fields: `_id` (a 24-character lowercase hex string assigned by the API), `schemaVersion` (1), `title`, `units` (1–16 unit objects, in page order), `fingerprint` (64 lowercase hex characters), `hidden` (boolean), and `createdAt` (ISO-8601 string), and MAY hold `creatorHash` (64 lowercase hex characters; see "Device key ownership") and `place` (see "Approximate place"). Each unit object SHALL hold exactly:
- `volume`: integer 0–100 (percent)
- `tubes`: integer 2–8
- `wind`: integer 0–100 (percent)
- `decay`: integer 3–120 (tenths of a second)
- `cutoff`: integer 0–1000 (the FREQUENCY slider ×1000)
- `resonance`: integer 5–180 (×10)
- `root`: integer 0–119 (MIDI note, C-1 to B8)
- `scale`: a scale name from the catalog
- `voice`: null or a voice id from the catalog
- `channel`: integer 1–16
- `midiMode`: `"poly"` or `"mono"`
- `notes`: boolean
- `x`, `y`: integers −32768–32767
- `rank`: integer 0–15, the unit's stacking order

A unit object MAY also hold `patch` and `instrument`.

`patch` is null or a 24-character lowercase hex string: the id of a patch in the library of the unit's external synth, with null meaning that synth's INIT patch. A unit SHALL hold `patch` when its `voice` is an external-synth voice (`x:<synth>`), and SHALL NOT hold it otherwise.

`instrument` is either `"chime"` (the tube chime) or `"furin"` (the furin bell). Every unit the API saves SHALL hold it. A stored unit without it SHALL be read as `"chime"`. A furin unit still holds `tubes` and `scale`, which windchime keeps for when the unit switches back to a tube chime.

The collection SHALL carry a database-level schema validator, at strict level with the error action. It SHALL enforce these types, ranges, required fields and the absence of any other field. `instrument`, `patch` and the document's `creatorHash` and `place` are allowed but not required, so documents stored before them stay valid. The database therefore SHALL refuse a non-conforming insert or update from any writer.

#### Scenario: Database refuses an extra field
- **WHEN** any client inserts a document into `chime_compositions` with a field not listed above, or with a unit missing `scale`
- **THEN** MongoDB rejects the write with a document validation error and nothing is stored

#### Scenario: Database refuses an out-of-range value
- **WHEN** any client inserts a document whose unit has `tubes: 9`, `volume: 0.5` or `instrument: "bell"`
- **THEN** MongoDB rejects the write

#### Scenario: Database refuses a malformed patch
- **WHEN** any client inserts a document whose unit has `patch: "XYZ"` or a 23-character hex string
- **THEN** MongoDB rejects the write

#### Scenario: Older document without an instrument
- **WHEN** a composition stored before `instrument` existed is listed or loaded
- **THEN** each of its units is returned with `instrument: CHIME`, and the document is otherwise unchanged

#### Scenario: Full root range
- **WHEN** a composition whose units have `root: 0` and `root: 119` is saved
- **THEN** it is stored, and a unit with `root: 120` or `root: -1` is refused

#### Scenario: Older documents stay valid
- **WHEN** the validator with `patch` is applied to the collection
- **THEN** every document stored before it still validates, and none of them gains a `patch` field

#### Scenario: Database refuses a malformed creator hash
- **WHEN** any client inserts a document whose `creatorHash` is not 64 lowercase hex characters
- **THEN** MongoDB rejects the write

#### Scenario: Owner-less documents stay valid
- **WHEN** the validator with `creatorHash` is applied to the collection
- **THEN** every document stored before it still validates, and none of them gains a `creatorHash`

#### Scenario: Database refuses a malformed place
- **WHEN** any client inserts a document whose `place` has a field other than `city`, `region`, `country`, `latitude` and `longitude`, a part longer than 64 characters, a `country` that is not two capital letters, a point out of range or not numbers, or only one of `latitude` and `longitude`
- **THEN** MongoDB rejects the write

#### Scenario: Place-less documents stay valid
- **WHEN** the validator with `place` is applied to the collection
- **THEN** every document stored before it still validates, and none of them gains a `place`

### Requirement: Voice and scale catalog
The API SHALL hold a catalog of windchime's scale names and voice ids, each voice with a display name. The catalog SHALL include windchime's built-in FURIN voice, `v6`, and its external-synth voices, whose ids are `x:` followed by the synth's id (the engine package name without `@dblodorn/` and `-engine`), starting with `x:casio-vz`, displayed as `CASIO VZ-10M`. The catalog SHALL only grow at the end, matching windchime's rule that scales and presets travel as indices, so every stored composition stays valid. A save SHALL be refused when a unit's `scale` is not in the catalog, or its `voice` is neither null nor in the catalog.

#### Scenario: Unknown scale
- **WHEN** a save names the scale `NOT-A-SCALE`
- **THEN** it fails with `BAD_USER_INPUT` naming the unit and field, and nothing is stored

#### Scenario: Unknown voice
- **WHEN** a save gives a unit the voice `s0:9999`
- **THEN** it fails with `BAD_USER_INPUT`, and nothing is stored

#### Scenario: FURIN voice
- **WHEN** a save gives a unit the voice `v6`
- **THEN** it is accepted

#### Scenario: External synth voice
- **WHEN** a save gives a unit the voice `x:casio-vz`
- **THEN** it is accepted, and a title naming that unit's instrument uses `CASIO VZ-10M`

#### Scenario: Unknown external synth
- **WHEN** a save gives a unit the voice `x:not-a-synth`
- **THEN** it fails with `BAD_USER_INPUT`, and nothing is stored

### Requirement: Anonymous save
`dmbkSoundSaveChimeComposition` SHALL save a composition without a session and SHALL record no account, email, session, IP address or client name with it. Its input SHALL be the units, optionally with a device key (see "Device key ownership") and an approximate place (see "Approximate place"). Every field SHALL be required except three:
- `voice`: an omitted value means the default voice (null).
- `instrument` (`CHIME` or `FURIN`): an omitted value means `CHIME`.
- `patch`: allowed only on a unit whose voice is an external synth, where an omitted value means null (the synth's INIT patch). A patch on any other unit, or a patch that is not 24 lowercase hex characters, SHALL fail with `BAD_USER_INPUT`. The API SHALL NOT check that the patch exists in the synth's library.

On output, `ChimeUnit.patch` SHALL be the stored patch for an external-synth unit and null for every other unit.

Any field outside the unit shape SHALL be refused. A save that breaks any rule of the composition storage requirement SHALL fail with `BAD_USER_INPUT` and store nothing. The API SHALL assign the id, title, fingerprint and creation time, and set `hidden` to false. It SHALL return the saved composition and whether it was newly created. Like every mutation, it requires a client API key; a keyless request is refused as the playground tier's rules say.

#### Scenario: Save from windchime
- **WHEN** windchime's server, with its key, saves a valid two-unit composition on a visitor's behalf
- **THEN** the response holds a `ChimeComposition` with a global ID, a generated title, the two units as given and `created: true`, and the document carries no account, IP or place

#### Scenario: Save without an instrument
- **WHEN** a client that predates the instrument field saves units without `instrument`
- **THEN** the save succeeds, and every unit is stored and returned with `instrument: CHIME`

#### Scenario: Save a furin
- **WHEN** a save gives a unit `instrument: FURIN`
- **THEN** the unit is stored and returned with `instrument: FURIN`

#### Scenario: Out-of-range input
- **WHEN** a save gives a unit `decay: 500`
- **THEN** it fails with `BAD_USER_INPUT`, and nothing is stored

#### Scenario: Too many units
- **WHEN** a save gives 17 units, or none
- **THEN** it fails with `BAD_USER_INPUT`, and nothing is stored

#### Scenario: Keyless save
- **WHEN** a request without an API key sends `dmbkSoundSaveChimeComposition` while key enforcement is on
- **THEN** it fails with `FORBIDDEN`, and nothing is stored

#### Scenario: Save an external synth unit
- **WHEN** a save gives one unit `voice: "x:casio-vz"` with a 24-hex `patch` and another `voice: "x:casio-vz"` without `patch`
- **THEN** the first is stored and returned with that patch, and the second with `patch: null`

#### Scenario: Patch on a soundfont unit
- **WHEN** a save gives a unit `voice: "v2"` and a `patch`
- **THEN** it fails with `BAD_USER_INPUT`, and nothing is stored

#### Scenario: Malformed patch
- **WHEN** a save gives an external-synth unit `patch: "ABC"`
- **THEN** it fails with `BAD_USER_INPUT`, and nothing is stored

### Requirement: Duplicate saves
The fingerprint SHALL be a hash of the composition's units in a canonical form, so two saves of identical units produce the same fingerprint. A tube-chime unit SHALL contribute exactly what it did before `instrument` existed, so every stored composition keeps its fingerprint. A furin unit SHALL hash differently from a tube-chime unit with the same other values. An external-synth unit's `patch` SHALL be part of its hash, so units differing only in patch (or INIT versus a shared patch) hash differently, and units that are not external synths SHALL contribute exactly what they did before `patch` existed. The place SHALL NOT be part of the fingerprint. At most one composition SHALL exist per fingerprint. Saving units identical to a stored composition SHALL return that composition with `created: false` and store nothing new; the stored composition's place (or its absence) SHALL be returned unchanged. This SHALL hold even when the stored one is hidden: a hidden composition is not re-listed by saving it again.

#### Scenario: Same composition twice
- **WHEN** the same units are saved twice
- **THEN** both responses carry the same composition id, the second has `created: false`, and the collection holds one document

#### Scenario: Moved unit is a new composition
- **WHEN** a composition is saved, then saved again with one unit's `x` changed
- **THEN** a second composition is created

#### Scenario: Composition stored before the instrument field
- **WHEN** a tube-chime composition stored before `instrument` existed is saved again, with or without `instrument: CHIME` on its units
- **THEN** the stored composition is returned with `created: false`

#### Scenario: Instrument changed
- **WHEN** a composition is saved, then saved again with one unit's `instrument` changed to `FURIN`
- **THEN** a second composition is created

#### Scenario: Patch changed
- **WHEN** a composition with an external-synth unit is saved, then saved again with that unit's `patch` changed
- **THEN** a second composition is created

#### Scenario: Stored fingerprints unchanged
- **WHEN** the fingerprint of every composition stored before `patch` existed is computed again
- **THEN** each equals its stored fingerprint

#### Scenario: Place added on a later save
- **WHEN** units are saved without a place, then saved again unchanged with a place
- **THEN** the second save returns the stored composition with `created: false` and `place: null`

#### Scenario: Different place on a later save
- **WHEN** units are saved with the place OAKLAND, CA, US, then saved again unchanged with another place or none
- **THEN** the stored composition is returned with OAKLAND, CA, US

### Requirement: Generated title
The API SHALL generate each composition's title from its units. Client input SHALL never supply any of it. A title SHALL be at most 40 characters, in upper case, and made only from:
- an ensemble word for the unit count (SOLO, DUO, TRIO, QUARTET, QUINTET, SEXTET, SEPTET, OCTET, or `<n> CHIMES` above eight);
- a key: a unit's root as a note name without octave (sharps, for example `C#`), followed by its scale name for a tube-chime unit. A furin unit's key is the note name alone.
- an instrument, which is a unit's voice display name without parenthesised parts, version tags or the font's `TB` tag. For the default voice it is TUBULAR BELLS for a tube-chime unit and FURIN for a furin unit.
- the joining words IN and FOR.

When the units differ in key or instrument, the title SHALL sample among them. The choice of unit, word order and template SHALL be drawn from the fingerprint, so a composition always gets the same title, and different compositions with the same ingredients can read differently. A title that would exceed 40 characters SHALL drop its ensemble word first, then shorten the instrument to its first word.

#### Scenario: Single chime
- **WHEN** one unit is saved with root 62, scale RYUKYU and the default voice
- **THEN** the title uses only the words SOLO, D, RYUKYU, TUBULAR BELLS, IN and FOR, for example `TUBULAR BELLS SOLO IN D RYUKYU`

#### Scenario: Single furin
- **WHEN** one furin unit is saved with root 74, scale RYUKYU and the default voice
- **THEN** the title uses only the words SOLO, D, FURIN, IN and FOR, for example `FURIN SOLO IN D`, and does not name the scale

#### Scenario: Stable title
- **WHEN** a composition's title is read twice, and its units are saved again
- **THEN** every read and the duplicate save return the same title

#### Scenario: Length cap
- **WHEN** the sampled ingredients would make a title longer than 40 characters
- **THEN** the stored title is at most 40 characters and still names the key

### Requirement: Public listing
`dmbkSoundChimeCompositions(first, after)` SHALL return visible compositions (not hidden), newest first, as a forward-only Relay connection, with no session or key required. `ChimeComposition` SHALL be a Node, so `node(id)` returns a visible composition and returns null for a hidden or missing one, to anyone but an admin. Its fields SHALL be `id`, `title`, `createdAt`, `unitCount` and `units`, and the units SHALL be returned exactly as stored. `hidden` SHALL be exposed to admins only, and resolve to null for everyone else.

#### Scenario: Browse
- **WHEN** an anonymous playground request asks for `dmbkSoundChimeCompositions(first: 20) { edges { node { title unitCount createdAt } } pageInfo { hasNextPage endCursor } }`
- **THEN** it receives up to 20 visible compositions, newest first, with a cursor for the next page

#### Scenario: Hidden composition
- **WHEN** a composition has been hidden
- **THEN** it is missing from the listing, and `node` returns null for its id to non-admins

#### Scenario: Backward paging refused
- **WHEN** a request passes `last` or `before`
- **THEN** it fails with `BAD_USER_INPUT`

### Requirement: Hiding compositions
`dmbkSoundSetChimeCompositionHidden(id, hidden)` SHALL set a composition's `hidden` flag and SHALL be allowed for admins only. Anyone else SHALL be refused with `FORBIDDEN`. Hiding SHALL remove the composition from the public listing at once, and unhiding SHALL restore it. Nothing SHALL delete a composition through the API.

#### Scenario: Admin hides
- **WHEN** an admin hides a composition
- **THEN** the next listing omits it, and the payload reports `hidden: true`

#### Scenario: Non-admin refused
- **WHEN** a signed-in non-admin, or an anonymous client request, tries to hide a composition
- **THEN** it fails with `FORBIDDEN`, and the flag is unchanged

### Requirement: Save rate limits
Saves SHALL be limited per end user. The end user is the IP its client forwards (see `api-access`). The budget SHALL default to 10 saves an hour, refilled evenly. A request with no forwarded IP SHALL share one budget per client. Each client SHALL also have a daily ceiling, defaulting to 500 saves. Both limits SHALL be configurable. Over a limit, the save SHALL fail with `RATE_LIMITED` and a retry time, and store nothing. A save that returns an existing duplicate SHALL count against the budget too.

#### Scenario: Burst from one visitor
- **WHEN** one end-user IP saves 11 different compositions within a minute
- **THEN** the eleventh fails with `RATE_LIMITED`, and the first ten are stored

#### Scenario: Visitors are limited separately
- **WHEN** one end-user IP has exhausted its budget
- **THEN** a save forwarded for another IP still succeeds

### Requirement: Device key ownership
A save MAY carry a `creatorKey`: the saving browser's device key, 43 base64url characters (32 random bytes), the same kind of key the synth libraries use. A malformed key SHALL fail the save with `BAD_USER_INPUT` and store nothing. When a save with a key creates a new composition, the document SHALL hold `creatorHash` = `sha256("chime-creator:" + creatorKey)`, and the API SHALL NOT store or log the key itself. A save that returns an existing composition (see "Duplicate saves") SHALL NOT add, change or remove its `creatorHash`, whichever key it carries. A save without a key SHALL store no `creatorHash`. `creatorHash` SHALL NOT be part of the fingerprint or the title, and SHALL NOT be exposed. Ownership grants nothing beyond being marked and listed: compositions still cannot be changed or deleted through the API.

`ChimeComposition.yours(creatorKey)` SHALL be true only when that key created the composition, and false for any other key, a malformed key, or a composition without `creatorHash`. `dmbkSoundChimeCompositions(creatorKey)` SHALL narrow the public listing to visible compositions that key created, newest first; a malformed key there SHALL fail with `BAD_USER_INPUT`.

#### Scenario: Save with a key
- **WHEN** a client saves new units with key A
- **THEN** the stored document holds `creatorHash` = `sha256("chime-creator:" + A)` and no field holds A itself

#### Scenario: Duplicate keeps its owner
- **WHEN** key A saves units, then key B saves the identical units
- **THEN** key B gets A's composition with `created: false`, its `creatorHash` is still A's, `yours(creatorKey: B)` is false and `yours(creatorKey: A)` is true

#### Scenario: Keyless save
- **WHEN** a client saves new units without `creatorKey`
- **THEN** the composition is stored without `creatorHash`, and `yours` is false for every key

#### Scenario: Malformed key
- **WHEN** a save passes `creatorKey: "abc"`
- **THEN** it fails with `BAD_USER_INPUT` and nothing is stored

#### Scenario: Listing one key's compositions
- **WHEN** a client lists `dmbkSoundChimeCompositions(first: 20, creatorKey: A)`
- **THEN** only visible compositions created with key A are returned, newest first

#### Scenario: Fingerprints unchanged
- **WHEN** the fingerprint of a composition saved with a key is computed
- **THEN** it equals the fingerprint of the same units saved without one

### Requirement: Approximate place
A save MAY carry `place`, an approximate location with three optional string parts, `city`, `region` (a state or province, typically an ISO 3166-2 subdivision code) and `country` (an ISO 3166-1 alpha-2 code), and an optional point, `latitude` (−90 to 90) and `longitude` (−180 to 180) in degrees, which SHALL be given together or not at all. The point SHALL be stored exactly as given, not rounded, so a small town keeps its own point. The API SHALL trim each part and drop empty ones, SHALL store `country` in capitals, and SHALL store no `place` when no part is left. A part longer than 64 characters, a `country` that is not two letters, a point out of range or missing one of its two numbers, or a field outside these five SHALL fail with `BAD_USER_INPUT` and store nothing. The place SHALL be stored only on a newly created composition (see "Duplicate saves"). On output, `ChimeComposition.place` SHALL be the stored place, with absent parts (and an absent point) null, or null when the composition has none, including every composition stored before `place` existed. The API SHALL NOT derive a place itself or check that it is real: the client's server is trusted to send only a place its visitor agreed to.

#### Scenario: Save with a place
- **WHEN** a save carries `place: { city: " Oakland ", region: "CA", country: "us" }`
- **THEN** the composition is stored and returned with `place: { city: "Oakland", region: "CA", country: "US" }`

#### Scenario: Country only
- **WHEN** a save carries `place: { country: "US", city: "" }`
- **THEN** it is stored and returned with `place: { city: null, region: null, country: "US", latitude: null, longitude: null }`

#### Scenario: Empty place
- **WHEN** a save carries `place: { city: "  " }`
- **THEN** the composition is stored with no place, and returned with `place: null`

#### Scenario: A point, exactly
- **WHEN** a save carries `place: { city: "Bolinas", region: "CA", country: "US", latitude: 37.90937, longitude: -122.68608 }`
- **THEN** it is stored and returned with exactly those numbers

#### Scenario: Malformed place
- **WHEN** a save carries a 65-character city, `country: "USA"`, `latitude: 91`, or a latitude without a longitude
- **THEN** it fails with `BAD_USER_INPUT`, and nothing is stored

#### Scenario: Older compositions
- **WHEN** a composition stored before `place` existed is listed or loaded
- **THEN** it is returned with `place: null`
