import assert from 'node:assert/strict';
import test from 'node:test';
import { VOICES, concatWavs, cueAtTime, encodeWav, silentWav, splitSentences } from '../web/tts-core.js';

test('Russian Piper voices list includes ruslan, dmitri, denis, irina', () => {
  assert.deepEqual(VOICES.map(v => v.id), [
    'ru_RU-ruslan-medium',
    'ru_RU-dmitri-medium',
    'ru_RU-denis-medium',
    'ru_RU-irina-medium',
  ]);
});

test('splitSentences preserves offsets and respects Russian abbreviations', () => {
  const text = 'Утром А. С. Пушкин вышел к реке. Вода была тихой!\nВ саду пели птицы? Да, и т.д. без конца.';
  const list = splitSentences(text, 0);
  assert.equal(list.length, 4);
  assert.equal(list[0].text, 'Утром А. С. Пушкин вышел к реке.');
  assert.equal(text.slice(list[0].start, list[0].end), list[0].text);
  assert.equal(list[1].paragraphBreak, true);
  assert.equal(list[2].text, 'В саду пели птицы?');
  assert.equal(list[3].text, 'Да, и т.д. без конца.');
});

test('concatWavs merges WAV buffers with pauses and builds accurate cues', () => {
  const w1 = encodeWav(new Uint8Array(22050 * 2), 22050).buffer; // 1.0s
  const w2 = encodeWav(new Uint8Array(11025 * 2), 22050).buffer; // 0.5s
  const merged = concatWavs([
    { wav: w1, start: 0, end: 15, pauseMs: 250 },
    { wav: w2, start: 16, end: 30, pauseMs: 0 },
  ]);
  assert.equal(String.fromCharCode(...merged.wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...merged.wav.slice(8, 12)), 'WAVE');
  assert.ok(Math.abs(merged.duration - 1.75) < 0.01);
  assert.equal(merged.cues.length, 2);
  assert.equal(cueAtTime(merged.cues, 0.4).start, 0);
  assert.equal(cueAtTime(merged.cues, 1.4).start, 16);
});

test('silentWav produces valid playable WAV header', () => {
  const wav = silentWav(40, 22050);
  assert.ok(wav.byteLength > 44);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
});
