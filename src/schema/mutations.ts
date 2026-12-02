import { builder } from './builder.js';
import { forbidden } from '../errors.js';
import { signInWithGoogle, signOut, type Viewer } from '../auth/viewer.js';
import { setPhotoHidden, updatePhoto } from '../lib/photos/repository.js';
import { deletePhotoWithFiles, finalizePhoto, reservePhotoUpload } from '../lib/photos/upload.js';
import { cursorFor } from '../lib/cursor.js';
import type { PhotoDoc } from '../models/photos.js';
import {
  completeTraining,
  createTraining,
  recordImages,
  setImageHidden,
  setTrainingAssets,
  setTrainingHidden,
} from '../lib/lora/repository.js';
import { PhotoRef } from './types/photo.js';
import { GeneratedImageRef, LoraTrainingRef } from './types/lora.js';
import { ViewerRef } from './types/viewer.js';
import { clearArenaProfile, setArenaProfile } from '../lib/arena/profile.js';
import { saveComposition, setCompositionHidden } from '../lib/chime/repository.js';
import { takeSave } from '../lib/chime/limits.js';
import { ChimeCompositionEdgeRef, ChimeCompositionRef, ChimePlaceInputRef, ChimeUnitInputRef } from './types/chime.js';
import { deleteVoice, saveVoice, setVoiceHidden, updateVoice } from '../lib/vz/repository.js';
import { takeWrite } from '../lib/vz/limits.js';
import { VzVoiceEdgeRef, VzVoiceRef } from './types/vz.js';
import * as Dx7 from '../lib/dx7/repository.js';
import { takeWrite as takeDx7Write } from '../lib/dx7/limits.js';
import { Dx7BankEdgeRef, Dx7BankRef, Dx7VoiceEdgeRef, Dx7VoiceRef } from './types/dx7.js';
import * as Dx7Banks from '../lib/dx7/banks.js';
import * as Juno60 from '../lib/juno60/repository.js';
import { takeWrite as takeJuno60Write } from '../lib/juno60/limits.js';
import { Juno60ArpeggioInputRef, Juno60VoiceEdgeRef, Juno60VoiceRef } from './types/juno60.js';
import { checkArpeggio, type Arpeggio } from '../lib/juno60/arpeggio.js';
import { InvalidInputError } from '../lib/cursor.js';
import { decodeGlobalID } from '@pothos/plugin-relay';
import { deleteComposition as deleteAlbumArtworkComposition, finalizeSave, reserveSave } from '../lib/album-artwork/save.js';
import { rename as renameAlbumArtworkComposition } from '../lib/album-artwork/repository.js';
import { MAX_SCENE_BYTES, MAX_THUMBNAIL_BYTES, NAME_MAX } from '../lib/album-artwork/shape.js';
import { AlbumArtworkCompositionEdgeRef, AlbumArtworkCompositionRef } from './types/album-artwork.js';

/*
 * Every mutation here is a Relay input-object mutation: one `input` argument,
 * a payload carrying the changed node, and an optional clientMutationId. Relay
 * merges the returned node into its store by global ID, so a client should
 * select the fields it displays in the payload.
 *
 * Mutations return the repository's result directly rather than reloading
 * through the per-request loader, which may hold a pre-mutation copy.
 */

builder.mutationType({});

// ---------------------------------------------------------------------------
// Auth

builder.relayMutationField(
  'signInWithGoogle',
  {
    inputFields: (t) => ({
      idToken: t.string({
        required: true,
        description: 'A Google ID token (Google Identity Services `credential`) issued to this API\'s OAuth client.',
      }),
    }),
  },
  {
    resolve: async (_root, { input }) => signInWithGoogle(input.idToken),
  },
  {
    outputFields: (t) => ({
      token: t.string({
        description: 'Send as `Authorization: Bearer <token>`. Revoked by `signOut`.',
        resolve: (payload) => payload.token,
      }),
      viewer: t.field({ type: ViewerRef, resolve: (payload: { viewer: Viewer }) => payload.viewer }),
    }),
  },
);

builder.mutationField('signOut', (t) =>
  t.boolean({
    description: "Revoke this request's session. False when there was no valid session to revoke.",
    resolve: (_root, _args, context) => signOut(context.request),
  }),
);

// ---------------------------------------------------------------------------
// Photos (admin)

builder.relayMutationField(
  'dmbkPhotosUpdatePhoto',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: PhotoRef }),
      title: t.string({ description: 'Omit to leave unchanged; null clears it.' }),
      keywords: t.stringList({ description: "Omit to leave unchanged. Replaces the photo's full set." }),
    }),
  },
  {
    authScopes: { admin: true },
    resolve: async (_root, { input }) => {
      const photo = await updatePhoto({
        id: input.id.id,
        title: input.title,
        keywords: input.keywords,
      });
      return { photo };
    },
  },
  {
    outputFields: (t) => ({
      photo: t.field({ type: PhotoRef, resolve: (payload) => payload.photo }),
    }),
  },
);

builder.relayMutationField(
  'dmbkPhotosSetPhotoHidden',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: PhotoRef }),
      hidden: t.boolean({ required: true }),
    }),
  },
  {
    authScopes: { admin: true },
    resolve: async (_root, { input }) => ({ photo: await setPhotoHidden(input.id.id, input.hidden) }),
  },
  {
    outputFields: (t) => ({
      photo: t.field({ type: PhotoRef, resolve: (payload) => payload.photo }),
    }),
  },
);

/** An edge outside any connection, so the admin list can `@prependEdge` a finalized photo. */
const PhotoEdgeRef = builder.objectRef<PhotoDoc>('DmbkPhotosPhotoEdge').implement({
  description: "A photo with its cursor in the `dmbkPhotos` ordering.",
  fields: (t) => ({
    cursor: t.string({ resolve: (photo) => cursorFor(photo) }),
    node: t.field({ type: PhotoRef, resolve: (photo) => photo }),
  }),
});

builder.relayMutationField(
  'dmbkPhotosReservePhotoUpload',
  {
    inputFields: (t) => ({
      contentType: t.string({ required: true, description: 'image/jpeg, image/png, image/webp or image/avif.' }),
      byteSize: t.int({ required: true, description: 'Size of the original in bytes; at most 50 MB.' }),
      title: t.string(),
      keywords: t.stringList(),
    }),
  },
  {
    authScopes: { admin: true },
    resolve: (_root, { input }) =>
      reservePhotoUpload({
        contentType: input.contentType,
        byteSize: input.byteSize,
        title: input.title,
        keywords: input.keywords,
      }),
  },
  {
    outputFields: (t) => ({
      photo: t.field({ type: PhotoRef, description: 'The new photo, `PENDING`.', resolve: (payload) => payload.photo }),
      uploadUrl: t.string({
        description:
          'PUT the original here, with the same Content-Type, then call `dmbkPhotosFinalizePhoto`. Expires after 15 minutes.',
        resolve: (payload) => payload.uploadUrl,
      }),
    }),
  },
);

builder.relayMutationField(
  'dmbkPhotosFinalizePhoto',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: PhotoRef }),
      title: t.string({ description: "Omit to keep the reservation's; null clears it." }),
      keywords: t.stringList({ description: "Omit to keep the reservation's. Replaces the full set." }),
    }),
  },
  {
    authScopes: { admin: true },
    resolve: async (_root, { input }) => {
      const photo = await finalizePhoto({ id: input.id.id, title: input.title, keywords: input.keywords });
      return { photo };
    },
  },
  {
    outputFields: (t) => ({
      photo: t.field({ type: PhotoRef, resolve: (payload) => payload.photo }),
      photoEdge: t.field({ type: PhotoEdgeRef, resolve: (payload) => payload.photo }),
    }),
  },
);

builder.relayMutationField(
  'dmbkPhotosDeletePhoto',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: PhotoRef }),
    }),
  },
  {
    authScopes: { admin: true },
    resolve: async (_root, { input }) => {
      await deletePhotoWithFiles(input.id.id);
      return { id: input.id.id };
    },
  },
  {
    outputFields: (t) => ({
      deletedPhotoId: t.globalID({
        description: 'For Relay `@deleteRecord`.',
        resolve: (payload) => ({ type: 'Photo', id: payload.id }),
      }),
    }),
  },
);

// ---------------------------------------------------------------------------
// LoRA (owner)

builder.relayMutationField(
  'loraTrainerSetTrainingHidden',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: LoraTrainingRef }),
      hidden: t.boolean({ required: true }),
    }),
  },
  {
    authScopes: { signedIn: true },
    resolve: async (_root, { input }, context) => ({
      loraTraining: await setTrainingHidden(context.viewer!, input.id.id, input.hidden),
    }),
  },
  {
    outputFields: (t) => ({
      loraTraining: t.field({ type: LoraTrainingRef, resolve: (payload) => payload.loraTraining }),
    }),
  },
);

builder.relayMutationField(
  'loraTrainerSetImageHidden',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: GeneratedImageRef }),
      hidden: t.boolean({ required: true }),
    }),
  },
  {
    authScopes: { signedIn: true },
    resolve: async (_root, { input }, context) => ({
      generatedImage: await setImageHidden(context.viewer!, input.id.id, input.hidden),
    }),
  },
  {
    outputFields: (t) => ({
      generatedImage: t.field({ type: GeneratedImageRef, resolve: (payload) => payload.generatedImage }),
    }),
  },
);

// ---------------------------------------------------------------------------
// LoRA records (signed in). lora-trainer runs the fal.ai work and the Spaces
// mirroring; these record what it produced. URL rules: lib/lora/urls.ts.

builder.relayMutationField(
  'loraTrainerCreateTraining',
  {
    inputFields: (t) => ({
      requestId: t.string({ required: true, description: 'The fal.ai queue request id. One training per request.' }),
      triggerWord: t.string({ required: true, description: '1–50 characters.' }),
      steps: t.int({ required: true, description: '100–2000.' }),
      imageUrls: t.stringList({ required: true, description: '1–20 https source image URLs.' }),
      arenaChannelUrl: t.string(),
      arenaChannelTitle: t.string({ description: 'Up to 200 characters.' }),
      trainerModel: t.string({
        description: 'The fal.ai endpoint id it was submitted to. Omitted: fal-ai/flux-lora-fast-training.',
      }),
    }),
  },
  {
    authScopes: { signedIn: true },
    resolve: async (_root, { input }, context) => ({
      loraTraining: await createTraining(context.viewer!, input),
    }),
  },
  {
    outputFields: (t) => ({
      loraTraining: t.field({ type: LoraTrainingRef, resolve: (payload) => payload.loraTraining }),
    }),
  },
);

builder.relayMutationField(
  'loraTrainerSetTrainingAssets',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: LoraTrainingRef }),
      trainingZipUrl: t.string({ description: 'Spaces CDN, under lora-trainer/. Omit to leave unchanged.' }),
      imageUrlsSpaces: t.stringList({
        description: 'Spaces mirrors of the source images, under lora-trainer/. Omit to leave unchanged.',
      }),
    }),
  },
  {
    authScopes: { signedIn: true },
    resolve: async (_root, { input }, context) => ({
      loraTraining: await setTrainingAssets(context.viewer!, input.id.id, input),
    }),
  },
  {
    outputFields: (t) => ({
      loraTraining: t.field({ type: LoraTrainingRef, resolve: (payload) => payload.loraTraining }),
    }),
  },
);

builder.relayMutationField(
  'loraTrainerCompleteTraining',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: LoraTrainingRef }),
      loraWeightsUrl: t.string({ required: true }),
      imageUrlsSpaces: t.stringList({ description: 'Backfilled source mirrors, under lora-trainer/. Replaces the stored ones.' }),
    }),
  },
  {
    authScopes: { signedIn: true },
    description: 'Mark a training completed. Already completed: changes nothing.',
    resolve: async (_root, { input }, context) => ({
      loraTraining: await completeTraining(context.viewer!, input.id.id, input),
    }),
  },
  {
    outputFields: (t) => ({
      loraTraining: t.field({ type: LoraTrainingRef, resolve: (payload) => payload.loraTraining }),
    }),
  },
);

const RecordImageInput = builder.inputType('LoraTrainerRecordImagesImageInput', {
  fields: (t) => ({
    id: t.string({
      required: true,
      description: "32 lowercase hex characters, chosen by the client (it keys the image's Spaces copy).",
    }),
    prompt: t.string({ required: true, description: '1–1000 characters.' }),
    imageUrl: t.string({ required: true, description: 'The fal.ai URL.' }),
    cdnUrl: t.string({ description: 'The Spaces copy, under lora-trainer/.' }),
    imageWidth: t.int(),
    imageHeight: t.int(),
    seed: t.string(),
    loraScaleValue: t.string(),
    loraScaleName: t.string(),
    genWidth: t.int({ description: 'The size requested from fal.ai.' }),
    genHeight: t.int(),
  }),
});

builder.relayMutationField(
  'loraTrainerRecordImages',
  {
    inputFields: (t) => ({
      loraTrainingId: t.globalID({ required: true, for: LoraTrainingRef }),
      images: t.field({ type: [RecordImageInput], required: true, description: '1–8 images.' }),
      generatorModel: t.string({
        description: 'The fal.ai endpoint id that generated the batch. Omitted: fal-ai/flux-lora.',
      }),
    }),
  },
  {
    authScopes: { signedIn: true },
    description: 'Record images generated with one completed LoRA, all or nothing.',
    resolve: async (_root, { input }, context) => {
      const { training, images } = await recordImages(
        context.viewer!,
        input.loraTrainingId.id,
        input.images,
        input.generatorModel,
      );
      return { loraTraining: training, generatedImages: images };
    },
  },
  {
    outputFields: (t) => ({
      loraTraining: t.field({ type: LoraTrainingRef, resolve: (payload) => payload.loraTraining }),
      generatedImages: t.field({
        type: [GeneratedImageRef],
        description: 'In input order.',
        resolve: (payload) => payload.generatedImages,
      }),
    }),
  },
);

// ---------------------------------------------------------------------------
// Are.na (signed in)

builder.relayMutationField(
  'arenaSetUser',
  {
    inputFields: (t) => ({
      slug: t.string({ required: true, description: 'The Are.na username, as in are.na/<slug>.' }),
    }),
  },
  {
    authScopes: { signedIn: true },
    description: "Save this account's Are.na user. Fails with NOT_FOUND when Are.na doesn't know the slug.",
    resolve: async (_root, { input }, context) => {
      await setArenaProfile(context.viewer!.id, input.slug);
      return { viewer: context.viewer! };
    },
  },
  {
    outputFields: (t) => ({
      viewer: t.field({ type: ViewerRef, resolve: (payload: { viewer: Viewer }) => payload.viewer }),
    }),
  },
);

builder.mutationField('arenaClearUser', (t) =>
  t.boolean({
    authScopes: { signedIn: true },
    description: "Forget this account's Are.na user. True even when none was saved.",
    resolve: async (_root, _args, context) => {
      await clearArenaProfile(context.viewer!.id);
      return true;
    },
  }),
);

// ---------------------------------------------------------------------------
// dmbk-sound: windchime compositions

builder.relayMutationField(
  'dmbkSoundSaveChimeComposition',
  {
    inputFields: (t) => ({
      units: t.field({ type: [ChimeUnitInputRef], required: true, description: 'The chimes in page order, 1–16.' }),
      creatorKey: t.string({ description: `${VZ_KEY} Marks a newly created composition as that key's; a duplicate keeps its owner.` }),
      place: t.field({
        type: ChimePlaceInputRef,
        description: 'An approximate place, sent only with the visitor\'s yes. Kept only on a newly created composition: a duplicate keeps its own place, or none.',
      }),
    }),
  },
  {
    description:
      'Save a composition anonymously, with a title the API generates. Identical units return the stored composition with `created: false`. Rate-limited per visitor (`X-End-User-IP`) and per client.',
    resolve: async (_root, { input }, context) => {
      // Only a client app's server saves, even while keyless requests still run as legacy.
      if (context.client === null) throw forbidden('Saving a composition requires a client API key.');
      takeSave(context.client, context.endUserIp);
      return saveComposition(input.units, input.creatorKey, input.place);
    },
  },
  {
    outputFields: (t) => ({
      chimeComposition: t.field({ type: ChimeCompositionRef, resolve: (payload) => payload.composition }),
      chimeCompositionEdge: t.field({ type: ChimeCompositionEdgeRef, resolve: (payload) => payload.composition }),
      created: t.boolean({ resolve: (payload) => payload.created }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundSetChimeCompositionHidden',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: ChimeCompositionRef }),
      hidden: t.boolean({ required: true }),
    }),
  },
  {
    authScopes: { admin: true },
    resolve: async (_root, { input }) => ({ composition: await setCompositionHidden(input.id.id, input.hidden) }),
  },
  {
    outputFields: (t) => ({
      chimeComposition: t.field({ type: ChimeCompositionRef, resolve: (payload) => payload.composition }),
    }),
  },
);

// ---------------------------------------------------------------------------
// dmbk-sound: VZ-10M voices (vz10m)

const VZ_DATA = 'The 336 decoded voice bytes as base64 (448 characters). The name is read from them.';
const VZ_KEY = "The saving browser's device key (32 random bytes, base64url). Only its hash is stored.";

/** Writes come only from a client app's server, which also forwards the visitor for the rate limit. */
function vzWrite(context: { client: string | null; endUserIp: string | null }): void {
  if (context.client === null) throw forbidden('Changing VZ voices requires a client API key.');
  takeWrite(context.client, context.endUserIp);
}

builder.relayMutationField(
  'dmbkSoundSaveVzVoice',
  {
    inputFields: (t) => ({
      data: t.string({ required: true, description: VZ_DATA }),
      creatorKey: t.string({ required: true, description: VZ_KEY }),
    }),
  },
  {
    description:
      'Save a voice anonymously under a device key. The same key saving identical bytes again returns the stored voice with `created: false`. Obscene names are refused (BAD_USER_INPUT). Rate-limited per visitor (`X-End-User-IP`) and per client.',
    resolve: async (_root, { input }, context) => {
      vzWrite(context);
      return saveVoice(input.data, input.creatorKey);
    },
  },
  {
    outputFields: (t) => ({
      vzVoice: t.field({ type: VzVoiceRef, resolve: (payload) => payload.voice }),
      vzVoiceEdge: t.field({ type: VzVoiceEdgeRef, resolve: (payload) => payload.voice }),
      created: t.boolean({ resolve: (payload) => payload.created }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundUpdateVzVoice',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: VzVoiceRef }),
      data: t.string({ required: true, description: VZ_DATA }),
      creatorKey: t.string({ required: true, description: 'The device key that saved the voice.' }),
    }),
  },
  {
    description: "Replace a voice's bytes (renaming it too, since the name is in them). Only the device key that saved it may; others get FORBIDDEN.",
    resolve: async (_root, { input }, context) => {
      vzWrite(context);
      return { voice: await updateVoice(input.id.id, input.data, input.creatorKey) };
    },
  },
  {
    outputFields: (t) => ({
      vzVoice: t.field({ type: VzVoiceRef, resolve: (payload) => payload.voice }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundDeleteVzVoice',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: VzVoiceRef }),
      creatorKey: t.string({ required: true, description: 'The device key that saved the voice.' }),
    }),
  },
  {
    description: 'Delete a voice for good. Only the device key that saved it may; others get FORBIDDEN.',
    resolve: async (_root, { input }, context) => {
      vzWrite(context);
      return { id: await deleteVoice(input.id.id, input.creatorKey) };
    },
  },
  {
    outputFields: (t) => ({
      deletedVzVoiceId: t.globalID({
        description: 'The deleted voice, for `@deleteRecord`.',
        resolve: (payload) => ({ type: 'VzVoice', id: payload.id }),
      }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundSetVzVoiceHidden',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: VzVoiceRef }),
      hidden: t.boolean({ required: true }),
    }),
  },
  {
    authScopes: { admin: true },
    resolve: async (_root, { input }) => ({ voice: await setVoiceHidden(input.id.id, input.hidden) }),
  },
  {
    outputFields: (t) => ({
      vzVoice: t.field({ type: VzVoiceRef, resolve: (payload) => payload.voice }),
    }),
  },
);

// ---------------------------------------------------------------------------
// dmbk-sound: Yamaha DX7 voices (dx7), on the VZ voices' plan

const DX7_DATA = 'The 155 unpacked voice bytes (VCED) as base64 (208 characters). The name is read from them.';

/** Writes come only from a client app's server, which also forwards the visitor for the rate limit. */
function dx7Write(context: { client: string | null; endUserIp: string | null }): void {
  if (context.client === null) throw forbidden('Changing DX7 voices requires a client API key.');
  takeDx7Write(context.client, context.endUserIp);
}

builder.relayMutationField(
  'dmbkSoundSaveDx7Voice',
  {
    inputFields: (t) => ({
      data: t.string({ required: true, description: DX7_DATA }),
      creatorKey: t.string({ required: true, description: VZ_KEY }),
    }),
  },
  {
    description:
      'Save a voice anonymously under a device key. The same key saving identical bytes again returns the stored voice with `created: false`. Obscene names are refused (BAD_USER_INPUT). Rate-limited per visitor (`X-End-User-IP`) and per client.',
    resolve: async (_root, { input }, context) => {
      dx7Write(context);
      return Dx7.saveVoice(input.data, input.creatorKey);
    },
  },
  {
    outputFields: (t) => ({
      dx7Voice: t.field({ type: Dx7VoiceRef, resolve: (payload) => payload.voice }),
      dx7VoiceEdge: t.field({ type: Dx7VoiceEdgeRef, resolve: (payload) => payload.voice }),
      created: t.boolean({ resolve: (payload) => payload.created }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundUpdateDx7Voice',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: Dx7VoiceRef }),
      data: t.string({ required: true, description: DX7_DATA }),
      creatorKey: t.string({ required: true, description: 'The device key that saved the voice.' }),
    }),
  },
  {
    description: "Replace a voice's bytes (renaming it too, since the name is in them). Only the device key that saved it may; others get FORBIDDEN.",
    resolve: async (_root, { input }, context) => {
      dx7Write(context);
      return { voice: await Dx7.updateVoice(input.id.id, input.data, input.creatorKey) };
    },
  },
  {
    outputFields: (t) => ({
      dx7Voice: t.field({ type: Dx7VoiceRef, resolve: (payload) => payload.voice }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundDeleteDx7Voice',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: Dx7VoiceRef }),
      creatorKey: t.string({ required: true, description: 'The device key that saved the voice.' }),
    }),
  },
  {
    description: 'Delete a voice for good. Only the device key that saved it may; others get FORBIDDEN.',
    resolve: async (_root, { input }, context) => {
      dx7Write(context);
      return { id: await Dx7.deleteVoice(input.id.id, input.creatorKey) };
    },
  },
  {
    outputFields: (t) => ({
      deletedDx7VoiceId: t.globalID({
        description: 'The deleted voice, for `@deleteRecord`.',
        resolve: (payload) => ({ type: 'Dx7Voice', id: payload.id }),
      }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundSetDx7VoiceHidden',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: Dx7VoiceRef }),
      hidden: t.boolean({ required: true }),
    }),
  },
  {
    authScopes: { admin: true },
    resolve: async (_root, { input }) => ({ voice: await Dx7.setVoiceHidden(input.id.id, input.hidden) }),
  },
  {
    outputFields: (t) => ({
      dx7Voice: t.field({ type: Dx7VoiceRef, resolve: (payload) => payload.voice }),
    }),
  },
);

// DX7 banks: 32 slots of DX7 voices, like a cartridge. Slots arrive as voice global IDs (or null for empty).

const BANK_SLOTS_ARG = 'Exactly 32, in cartridge order: a Dx7Voice global ID, or null for an empty slot.';

/** Global IDs → 24-hex voice ids; anything that isn't a Dx7Voice id is refused. */
function slotIds(slots: readonly (string | null | undefined)[]): (string | null)[] {
  return slots.map((s) => {
    if (s === null || s === undefined || s === '') return null;
    let decoded: { typename: string; id: string };
    try { decoded = decodeGlobalID(s); } catch { throw new InvalidInputError('slots: each slot is a Dx7Voice ID or null.'); }
    if (decoded.typename !== 'Dx7Voice') throw new InvalidInputError('slots: each slot is a Dx7Voice ID or null.');
    return decoded.id;
  });
}

builder.relayMutationField(
  'dmbkSoundSaveDx7Bank',
  {
    inputFields: (t) => ({
      name: t.string({ required: true, description: 'The bank\'s name, 1 to 20 printable ASCII characters.' }),
      slots: t.stringList({ required: { list: true, items: false }, description: BANK_SLOTS_ARG }),
      creatorKey: t.string({ required: true, description: VZ_KEY }),
    }),
  },
  {
    description: 'Save a bank anonymously under a device key. The same key saving an identical bank again returns it with `created: false`. Every voice must be a saved, visible DX7 voice (anyone\'s). Shares the DX7 write budget.',
    resolve: async (_root, { input }, context) => {
      dx7Write(context);
      return Dx7Banks.saveBank(input.name, slotIds(input.slots), input.creatorKey);
    },
  },
  {
    outputFields: (t) => ({
      dx7Bank: t.field({ type: Dx7BankRef, resolve: (payload) => payload.bank }),
      dx7BankEdge: t.field({ type: Dx7BankEdgeRef, resolve: (payload) => payload.bank }),
      created: t.boolean({ resolve: (payload) => payload.created }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundUpdateDx7Bank',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: Dx7BankRef }),
      name: t.string({ required: true }),
      slots: t.stringList({ required: { list: true, items: false }, description: BANK_SLOTS_ARG }),
      creatorKey: t.string({ required: true, description: 'The device key that saved the bank.' }),
    }),
  },
  {
    description: "Replace a bank's name and slots. Only the device key that saved it may; others get FORBIDDEN.",
    resolve: async (_root, { input }, context) => {
      dx7Write(context);
      return { bank: await Dx7Banks.updateBank(input.id.id, input.name, slotIds(input.slots), input.creatorKey) };
    },
  },
  {
    outputFields: (t) => ({
      dx7Bank: t.field({ type: Dx7BankRef, resolve: (payload) => payload.bank }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundDeleteDx7Bank',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: Dx7BankRef }),
      creatorKey: t.string({ required: true, description: 'The device key that saved the bank.' }),
    }),
  },
  {
    description: 'Delete a bank for good (its voices stay). Only the device key that saved it may; others get FORBIDDEN.',
    resolve: async (_root, { input }, context) => {
      dx7Write(context);
      return { id: await Dx7Banks.deleteBank(input.id.id, input.creatorKey) };
    },
  },
  {
    outputFields: (t) => ({
      deletedDx7BankId: t.globalID({
        description: 'The deleted bank, for `@deleteRecord`.',
        resolve: (payload) => ({ type: 'Dx7Bank', id: payload.id }),
      }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundSetDx7BankHidden',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: Dx7BankRef }),
      hidden: t.boolean({ required: true }),
    }),
  },
  {
    authScopes: { admin: true },
    resolve: async (_root, { input }) => ({ bank: await Dx7Banks.setBankHidden(input.id.id, input.hidden) }),
  },
  {
    outputFields: (t) => ({
      dx7Bank: t.field({ type: Dx7BankRef, resolve: (payload) => payload.bank }),
    }),
  },
);

// ---------------------------------------------------------------------------
// dmbk-sound: Roland Juno-60 patches (juno60), on the VZ voices' plan

const JUNO60_DATA = "The 42 patch bytes (the juno60 editor's layout) as base64 (56 characters). The name is read from them.";
const JUNO60_ARPEGGIO = 'The arpeggiator settings to keep beside the bytes; omitted or the default means none (the arpeggiator off).';

/** Writes come only from a client app's server, which also forwards the visitor for the rate limit. */
function juno60Write(context: { client: string | null; endUserIp: string | null }): void {
  if (context.client === null) throw forbidden('Changing Juno-60 patches requires a client API key.');
  takeJuno60Write(context.client, context.endUserIp);
}

builder.relayMutationField(
  'dmbkSoundSaveJuno60Voice',
  {
    inputFields: (t) => ({
      data: t.string({ required: true, description: JUNO60_DATA }),
      arpeggio: t.field({ type: Juno60ArpeggioInputRef, description: JUNO60_ARPEGGIO }),
      creatorKey: t.string({ required: true, description: VZ_KEY }),
    }),
  },
  {
    description:
      'Save a patch anonymously under a device key. The same key saving identical bytes and arpeggio again returns the stored patch with `created: false`. Obscene names are refused (BAD_USER_INPUT). Rate-limited per visitor (`X-End-User-IP`) and per client.',
    resolve: async (_root, { input }, context) => {
      juno60Write(context);
      return Juno60.saveVoice(input.data, input.creatorKey, { arpeggio: checkArpeggio(input.arpeggio as Arpeggio | null | undefined) });
    },
  },
  {
    outputFields: (t) => ({
      juno60Voice: t.field({ type: Juno60VoiceRef, resolve: (payload) => payload.voice }),
      juno60VoiceEdge: t.field({ type: Juno60VoiceEdgeRef, resolve: (payload) => payload.voice }),
      created: t.boolean({ resolve: (payload) => payload.created }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundUpdateJuno60Voice',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: Juno60VoiceRef }),
      data: t.string({ required: true, description: JUNO60_DATA }),
      arpeggio: t.field({ type: Juno60ArpeggioInputRef, description: `${JUNO60_ARPEGGIO} Omitted removes the stored settings.` }),
      creatorKey: t.string({ required: true, description: 'The device key that saved the patch.' }),
    }),
  },
  {
    description: "Replace a patch's bytes (renaming it too, since the name is in them). Only the device key that saved it may; others get FORBIDDEN.",
    resolve: async (_root, { input }, context) => {
      juno60Write(context);
      return { voice: await Juno60.updateVoice(input.id.id, input.data, input.creatorKey, { arpeggio: checkArpeggio(input.arpeggio as Arpeggio | null | undefined) }) };
    },
  },
  {
    outputFields: (t) => ({
      juno60Voice: t.field({ type: Juno60VoiceRef, resolve: (payload) => payload.voice }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundDeleteJuno60Voice',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: Juno60VoiceRef }),
      creatorKey: t.string({ required: true, description: 'The device key that saved the patch.' }),
    }),
  },
  {
    description: 'Delete a patch for good. Only the device key that saved it may; others get FORBIDDEN.',
    resolve: async (_root, { input }, context) => {
      juno60Write(context);
      return { id: await Juno60.deleteVoice(input.id.id, input.creatorKey) };
    },
  },
  {
    outputFields: (t) => ({
      deletedJuno60VoiceId: t.globalID({
        description: 'The deleted patch, for `@deleteRecord`.',
        resolve: (payload) => ({ type: 'Juno60Voice', id: payload.id }),
      }),
    }),
  },
);

builder.relayMutationField(
  'dmbkSoundSetJuno60VoiceHidden',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: Juno60VoiceRef }),
      hidden: t.boolean({ required: true }),
    }),
  },
  {
    authScopes: { admin: true },
    resolve: async (_root, { input }) => ({ voice: await Juno60.setVoiceHidden(input.id.id, input.hidden) }),
  },
  {
    outputFields: (t) => ({
      juno60Voice: t.field({ type: Juno60VoiceRef, resolve: (payload) => payload.voice }),
    }),
  },
);

// Album-artwork compositions (openspec/specs/album-artwork-compositions): owner-only, the scene bytes go
// client → Space through the presigned URLs, never through this API.

builder.relayMutationField(
  'dmbkAlbumArtworkReserveCompositionSave',
  {
    inputFields: (t) => ({
      id: t.globalID({
        for: AlbumArtworkCompositionRef,
        description: 'A composition you own, to save a new revision of it (Save). Omit to create a new one (Save as…).',
      }),
      name: t.string({ required: true, description: `1–${NAME_MAX} characters; names a new composition until finalize reads the scene's own.` }),
      byteSize: t.int({ required: true, description: `Size of the scene JSON in bytes; at most ${MAX_SCENE_BYTES}.` }),
      thumbnailByteSize: t.int({ required: true, description: `Size of the thumbnail in bytes; at most ${MAX_THUMBNAIL_BYTES}.` }),
      thumbnailType: t.string({ description: 'image/webp (the default) or image/jpeg, for browsers that cannot encode WebP.' }),
    }),
  },
  {
    authScopes: { signedIn: true },
    resolve: (_root, { input }, context) =>
      reserveSave(context.viewer!, {
        id: input.id?.id,
        name: input.name,
        byteSize: input.byteSize,
        thumbnailByteSize: input.thumbnailByteSize,
        thumbnailType: input.thumbnailType,
      }),
  },
  {
    outputFields: (t) => ({
      compositionId: t.globalID({ description: 'The composition this revision belongs to.', resolve: (p) => ({ type: 'AlbumArtworkComposition', id: p.composition._id }) }),
      revision: t.string({ description: 'Pass to `dmbkAlbumArtworkFinalizeCompositionSave`.', resolve: (p) => p.revision }),
      sceneUploadUrl: t.string({
        description: 'PUT the composition document here with Content-Type application/json. Expires after 15 minutes.',
        resolve: (p) => p.sceneUploadUrl,
      }),
      thumbnailUploadUrl: t.string({
        description: 'PUT the thumbnail here with its Content-Type (the reserved thumbnailType). Expires after 15 minutes.',
        resolve: (p) => p.thumbnailUploadUrl,
      }),
    }),
  },
);

builder.relayMutationField(
  'dmbkAlbumArtworkFinalizeCompositionSave',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: AlbumArtworkCompositionRef }),
      revision: t.string({ required: true, description: 'The revision the reserve returned.' }),
    }),
  },
  {
    authScopes: { signedIn: true },
    resolve: async (_root, { input }, context) => ({
      composition: await finalizeSave(context.viewer!, { id: input.id.id, revision: input.revision }),
    }),
  },
  {
    outputFields: (t) => ({
      composition: t.field({ type: AlbumArtworkCompositionRef, resolve: (p) => p.composition }),
      compositionEdge: t.field({ type: AlbumArtworkCompositionEdgeRef, resolve: (p) => p.composition }),
    }),
  },
);

builder.relayMutationField(
  'dmbkAlbumArtworkRenameComposition',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: AlbumArtworkCompositionRef }),
      name: t.string({ required: true, description: `1–${NAME_MAX} characters.` }),
    }),
  },
  {
    authScopes: { signedIn: true },
    resolve: async (_root, { input }, context) => {
      const name = input.name.trim();
      if (!name || name.length > NAME_MAX) throw new InvalidInputError(`A name is 1–${NAME_MAX} characters.`);
      return { composition: await renameAlbumArtworkComposition(context.viewer!, input.id.id, name) };
    },
  },
  {
    outputFields: (t) => ({
      composition: t.field({ type: AlbumArtworkCompositionRef, resolve: (p) => p.composition }),
    }),
  },
);

builder.relayMutationField(
  'dmbkAlbumArtworkDeleteComposition',
  {
    inputFields: (t) => ({
      id: t.globalID({ required: true, for: AlbumArtworkCompositionRef }),
    }),
  },
  {
    authScopes: { signedIn: true },
    resolve: async (_root, { input }, context) => ({
      deletedId: await deleteAlbumArtworkComposition(context.viewer!, input.id.id),
    }),
  },
  {
    outputFields: (t) => ({
      deletedId: t.globalID({ resolve: (p) => ({ type: 'AlbumArtworkComposition', id: p.deletedId }) }),
    }),
  },
);
