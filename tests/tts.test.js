import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VOICES,
  buildGeminiRequest,
  concatPcm,
  cueAtTime,
  decodeBase64,
  silentWav,
  splitBlocks,
} from '../web/tts-core.js';

test('Gemini TTS voices list includes 6 expressive voices starting with Charon', () => {
  assert.equal(VOICES.length, 6);
  assert.equal(VOICES[0].id, 'Charon');
});

test('buildGeminiRequest formats AUDIO modality and prebuiltVoiceConfig', () => {
  const req = buildGeminiRequest('Привет мир.', 'Orus');
  assert.deepEqual(req.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(req.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Orus');
  assert.match(req.contents[0].parts[0].text, /Привет мир\./);
});

test('splitBlocks cuts text on paragraph or sentence boundaries', () => {
  const text = 'Первое предложение книги. Второе предложение книги.\nТретий абзац с продолжением истории! Четвёртое предложение.';
  const blocks = splitBlocks(text, 0, 60, 4);
  assert.ok(blocks.length >= 2);
  assert.equal(blocks[0].start, 0);
  assert.ok(blocks[0].text.endsWith('.'));
});

test('concatPcm merges raw 24kHz PCM chunks with pauses into valid WAV and cues', () => {
  const pcm1 = new Uint8Array(24000 * 2); // 1.0s
  const pcm2 = new Uint8Array(12000 * 2); // 0.5s
  const merged = concatPcm([
    { pcm: pcm1, start: 0, end: 100, pauseMs: 500 },
    { pcm: pcm2, start: 101, end: 200, pauseMs: 0 },
  ], 24000);
  assert.equal(String.fromCharCode(...merged.wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...merged.wav.slice(8, 12)), 'WAVE');
  assert.ok(Math.abs(merged.duration - 2.0) < 0.01);
  assert.equal(cueAtTime(merged.cues, 0.4).start, 0);
  assert.equal(cueAtTime(merged.cues, 1.7).start, 101);
});

test('decodeBase64 and silentWav work cleanly', () => {
  const bytes = decodeBase64('AQIDBA==');
  assert.deepEqual([...bytes], [1, 2, 3, 4]);
  assert.equal(String.fromCharCode(...silentWav(40).slice(0, 4)), 'RIFF');
});
