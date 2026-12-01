import { builder } from '../builder.js';
import type { ChimeCompositionDoc } from '../../models/chime.js';
import { DEFAULT_INSTRUMENT, INT_FIELDS, MAX_UNITS, PLACE_PART_MAX, type ChimePlace, type ChimeUnit } from '../../lib/chime/shape.js';
import { cursorFor } from '../../lib/cursor.js';
import { isCompositionCreator } from '../../lib/chime/repository.js';

/*
 * Saved windchime compositions (openspec/specs/chime-compositions). Unit values
 * are the integers windchime's share links use; each field's description gives
 * its range and step. Validation happens in the repository (`lib/chime/shape.ts`),
 * so these input types only describe the shape.
 */

export const ChimeMidiModeEnum = builder.enumType('ChimeMidiMode', {
  values: {
    POLY: { value: 'poly' },
    MONO: { value: 'mono' },
  } as const,
});

export const ChimeInstrumentEnum = builder.enumType('ChimeInstrument', {
  description: 'The instrument a unit is: the tube chime, or the furin bell (one note, its root).',
  values: {
    CHIME: { value: 'chime' },
    FURIN: { value: 'furin' },
  } as const,
});

const range = (field: keyof typeof INT_FIELDS, what: string) =>
  `${what}, ${INT_FIELDS[field][0]}–${INT_FIELDS[field][1]}.`;

const DESCRIPTIONS = {
  volume: range('volume', 'VOLUME in percent'),
  tubes: range('tubes', 'Tube count'),
  wind: range('wind', 'WIND in percent'),
  decay: range('decay', 'DECAY in tenths of a second'),
  cutoff: range('cutoff', 'The FREQUENCY slider × 1000'),
  resonance: range('resonance', 'RESONANCE × 10'),
  root: range('root', 'Root MIDI note'),
  channel: range('channel', 'MIDI channel'),
  x: range('x', 'Horizontal offset from the page center, in CSS px'),
  y: range('y', 'Vertical offset from the page center, in CSS px'),
  rank: range('rank', 'Stacking order among the units, 0 at the back'),
  scale: "A scale name from windchime's catalog.",
  voice:
    "A voice id from windchime's catalog (`v<i>` built-in, `s0:<p>` GM preset, `x:<synth>` external synth); null for the default.",
  patch:
    "External-synth units only: the patch's id in that synth's library (24 lowercase hex, the `_id` of e.g. a VzVoice), null for the synth's INIT patch.",
} as const;

export const ChimeUnitRef = builder.objectRef<ChimeUnit>('ChimeUnit').implement({
  description: 'One chime of a saved composition.',
  fields: (t) => ({
    volume: t.exposeInt('volume', { description: DESCRIPTIONS.volume }),
    tubes: t.exposeInt('tubes', { description: DESCRIPTIONS.tubes }),
    wind: t.exposeInt('wind', { description: DESCRIPTIONS.wind }),
    decay: t.exposeInt('decay', { description: DESCRIPTIONS.decay }),
    cutoff: t.exposeInt('cutoff', { description: DESCRIPTIONS.cutoff }),
    resonance: t.exposeInt('resonance', { description: DESCRIPTIONS.resonance }),
    root: t.exposeInt('root', { description: DESCRIPTIONS.root }),
    scale: t.exposeString('scale', { description: DESCRIPTIONS.scale }),
    voice: t.exposeString('voice', { nullable: true, description: DESCRIPTIONS.voice }),
    channel: t.exposeInt('channel', { description: DESCRIPTIONS.channel }),
    midiMode: t.field({ type: ChimeMidiModeEnum, resolve: (u) => u.midiMode }),
    notes: t.exposeBoolean('notes', { description: 'Whether the tube-notes drawer is shown.' }),
    x: t.exposeInt('x', { description: DESCRIPTIONS.x }),
    y: t.exposeInt('y', { description: DESCRIPTIONS.y }),
    rank: t.exposeInt('rank', { description: DESCRIPTIONS.rank }),
    instrument: t.field({
      type: ChimeInstrumentEnum,
      description: 'CHIME for units saved before instruments existed.',
      resolve: (u) => u.instrument ?? DEFAULT_INSTRUMENT,
    }),
    patch: t.string({
      nullable: true,
      description: `${DESCRIPTIONS.patch} Null on every other unit.`,
      resolve: (u) => u.patch ?? null,
    }),
  }),
});

export const ChimeUnitInputRef = builder.inputType('ChimeUnitInput', {
  description: 'One chime to save. Every field is required except `voice`, `instrument` and `patch`.',
  fields: (t) => ({
    volume: t.int({ required: true, description: DESCRIPTIONS.volume }),
    tubes: t.int({ required: true, description: DESCRIPTIONS.tubes }),
    wind: t.int({ required: true, description: DESCRIPTIONS.wind }),
    decay: t.int({ required: true, description: DESCRIPTIONS.decay }),
    cutoff: t.int({ required: true, description: DESCRIPTIONS.cutoff }),
    resonance: t.int({ required: true, description: DESCRIPTIONS.resonance }),
    root: t.int({ required: true, description: DESCRIPTIONS.root }),
    scale: t.string({ required: true, description: DESCRIPTIONS.scale }),
    voice: t.string({ description: `${DESCRIPTIONS.voice} Omitted means null.` }),
    channel: t.int({ required: true, description: DESCRIPTIONS.channel }),
    midiMode: t.field({ type: ChimeMidiModeEnum, required: true }),
    notes: t.boolean({ required: true }),
    x: t.int({ required: true, description: DESCRIPTIONS.x }),
    y: t.int({ required: true, description: DESCRIPTIONS.y }),
    rank: t.int({ required: true, description: DESCRIPTIONS.rank }),
    instrument: t.field({ type: ChimeInstrumentEnum, description: 'Omitted means CHIME.' }),
    patch: t.string({ description: `${DESCRIPTIONS.patch} Omitted means null. Refused on any other unit.` }),
  }),
});

const PLACE_PARTS = {
  city: `The city, at most ${PLACE_PART_MAX} characters.`,
  region: `The state or province, typically an ISO 3166-2 subdivision code (\`CA\`), at most ${PLACE_PART_MAX} characters.`,
  country: 'The ISO 3166-1 alpha-2 country code, in capitals (`US`).',
  latitude: 'Degrees, −90–90: the hosting platform\'s point for the visitor\'s IP, as given (often the city or town center). With `longitude`, or neither.',
  longitude: 'Degrees, −180–180, with `latitude`.',
} as const;

export const ChimePlaceRef = builder.objectRef<ChimePlace>('ChimePlace').implement({
  description: 'An approximate place, from the IP of the visitor who saved, attached only with their yes. Absent parts are null.',
  fields: (t) => ({
    city: t.string({ nullable: true, description: PLACE_PARTS.city, resolve: (p) => p.city ?? null }),
    region: t.string({ nullable: true, description: PLACE_PARTS.region, resolve: (p) => p.region ?? null }),
    country: t.string({ nullable: true, description: PLACE_PARTS.country, resolve: (p) => p.country ?? null }),
    latitude: t.float({ nullable: true, description: PLACE_PARTS.latitude, resolve: (p) => p.latitude ?? null }),
    longitude: t.float({ nullable: true, description: PLACE_PARTS.longitude, resolve: (p) => p.longitude ?? null }),
  }),
});

export const ChimePlaceInputRef = builder.inputType('ChimePlaceInput', {
  description: 'An approximate place to attach to a new composition, with the visitor\'s yes. Parts are trimmed, empty ones dropped; the country is capitalized and must be two letters.',
  fields: (t) => ({
    city: t.string({ description: PLACE_PARTS.city }),
    region: t.string({ description: PLACE_PARTS.region }),
    country: t.string({ description: 'An ISO 3166-1 alpha-2 country code.' }),
    latitude: t.float({ description: PLACE_PARTS.latitude }),
    longitude: t.float({ description: PLACE_PARTS.longitude }),
  }),
});

export const ChimeCompositionRef = builder.objectRef<ChimeCompositionDoc>('ChimeComposition');

builder.node(ChimeCompositionRef, {
  description: `A windchime composition saved anonymously: 1–${MAX_UNITS} chimes. Hidden ones are visible to admins only.`,
  id: { resolve: (c) => c._id },
  isTypeOf: (value) => typeof value === 'object' && value !== null && 'fingerprint' in value && 'units' in value,
  loadMany: (ids, context) => Promise.all(ids.map((id) => context.compositionLoader.load(id))),
  fields: (t) => ({
    title: t.exposeString('title', { description: 'Generated by the API from the units: ensemble, key and instrument.' }),
    createdAt: t.exposeString('createdAt', { description: 'ISO-8601.' }),
    unitCount: t.int({ resolve: (c) => c.units.length }),
    units: t.field({ type: [ChimeUnitRef], description: 'In page order.', resolve: (c) => c.units }),
    place: t.field({
      type: ChimePlaceRef,
      nullable: true,
      description: 'The approximate place it was saved from, when the visitor agreed to attach one; null otherwise.',
      resolve: (c) => c.place ?? null,
    }),
    yours: t.boolean({
      description: 'True when this device key created the composition; false for any other or malformed key, and for compositions saved without one.',
      args: { creatorKey: t.arg.string({ required: true }) },
      resolve: (c, args) => isCompositionCreator(c, args.creatorKey),
    }),
    hidden: t.boolean({
      nullable: true,
      description: 'Admin only.',
      authScopes: { admin: true },
      unauthorizedResolver: () => null,
      resolve: (c) => c.hidden,
    }),
  }),
});

/** An edge outside any connection, so a client can `@prependEdge` a saved composition. */
export const ChimeCompositionEdgeRef = builder.objectRef<ChimeCompositionDoc>('DmbkSoundChimeCompositionEdge').implement({
  description: 'A composition with its cursor in the `dmbkSoundChimeCompositions` ordering.',
  fields: (t) => ({
    cursor: t.string({ resolve: (c) => cursorFor(c) }),
    node: t.field({ type: ChimeCompositionRef, resolve: (c) => c }),
  }),
});
