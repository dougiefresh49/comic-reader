-- voices.loudness_gain_db (#998): how many dB the reader turns this voice up
-- or down, so every character plays at about the same loudness while a yell
-- stays louder than a whisper from the same voice. Written by
-- scripts/measure-voice-loudness.ts from the voice's stored clips. Null means
-- not measured, and the voice plays as it was rendered. Nothing in ElevenLabs
-- and no stored clip changes. The table's RLS and grants are unchanged.

alter table voices
  add column loudness_gain_db real;

comment on column voices.loudness_gain_db is
  'Playback gain in dB that evens out this voice (#998); null means not measured.';
