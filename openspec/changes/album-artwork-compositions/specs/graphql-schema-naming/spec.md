# Spec Delta

## MODIFIED Requirements

### Requirement: Database-scoped fields carry the database prefix
Every root Query field, root Mutation field and `Viewer` field that reads or writes a database SHALL begin with that database's name in camelCase: `dmbkPhotos` for `dmbk-photos`, `dmbkSound` for `dmbk-sound`, `loraTrainer` for `lora-trainer` and `dmbkAlbumArtwork` for `dmbk-album-artwork`. If the prefix already says a word, the rest of the name SHALL leave it out (`dmbkPhotos`, not `dmbkPhotosPhotos`; `dmbkSoundPlaylists`, not `dmbkSoundSoundPlaylists`; `loraTrainerTrainings`, not `loraTrainerLoraTrainings`). This rule SHALL apply to fields added later as well, including the Phase 2 and Phase 3 fields.

#### Scenario: New field follows the convention
- **WHEN** a root Query, Mutation or `Viewer` field that reads or writes `dmbk-photos`, `dmbk-sound`, `lora-trainer` or `dmbk-album-artwork` is added
- **THEN** its name starts with `dmbkPhotos`, `dmbkSound`, `loraTrainer` or `dmbkAlbumArtwork` to match that database
