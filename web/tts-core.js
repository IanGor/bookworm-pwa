export const VOICES = [
  { id: 'Charon', label: 'Харон (глубокий муж.)' },
  { id: 'Orus', label: 'Орус (тёплый муж.)' },
  { id: 'Fenrir', label: 'Фенрир (выразительный муж.)' },
  { id: 'Enceladus', label: 'Энцелад (мягкий муж.)' },
  { id: 'Aoede', label: 'Аэда (тёплый жен.)' },
  { id: 'Kore', label: 'Кора (спокойный жен.)' },
];

export const RATES = [0.85, 1, 1.15, 1.3, 1.5, 1.75];

export const GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts';
export const GEMINI_TTS_URL =
  `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TTS_MODEL}:generateContent`;

const STYLE_PROMPT =
  'Прочитай следующий фрагмент художественной книги на русском языке спокойно, живо и выразительно, ' +
  'как профессиональный диктор аудиокниги, с естественными книжными паузами и правильными ударениями. ' +
  'Не добавляй никаких вступлений или комментариев, озвучь только приведённый текст:\n\n';

export function buildGeminiRequest(text, voiceName) {
  return {
    contents: [{ parts: [{ text: STYLE_PROMPT + text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  };
}

export function splitBlocks(text, fromOffset = 0, blockChars = 1400, maxBlocks = 4) {
  const blocks = [];
  let cursor = Math.max(0, fromOffset);
  while (cursor < text.length && /\s/.test(text[cursor])) cursor++;

  while (cursor < text.length && blocks.length < maxBlocks) {
    const start = cursor;
    let end = Math.min(text.length, start + blockChars);
    if (end < text.length) {
      const slice = text.slice(start, end);
      const minCut = Math.floor(blockChars * 0.55);
      const paraCut = slice.lastIndexOf('\n');
      let cut = -1;
      if (paraCut >= minCut) {
        cut = paraCut + 1;
      } else {
        for (let i = slice.length - 1; i >= minCut; i--) {
          const ch = slice[i];
          const next = slice[i + 1] ?? text[start + i + 1] ?? '';
          if ((ch === '.' || ch === '!' || ch === '?' || ch === '…') && (!next || /[\s»"')\]]/.test(next))) {
            cut = i + 1;
            while (cut < slice.length && /[»"')\]…!?]/.test(slice[cut])) cut++;
            break;
          }
        }
      }
      if (cut > 0) end = start + cut;
      else {
        const space = slice.lastIndexOf(' ');
        if (space >= minCut) end = start + space;
      }
    }
    const raw = text.slice(start, end).trim();
    if (raw && /[А-ЯЁа-яёA-Za-z0-9]/.test(raw)) {
      blocks.push({ start, end, text: raw });
    }
    cursor = end;
    while (cursor < text.length && /\s/.test(text[cursor])) cursor++;
  }
  return blocks;
}

export function decodeBase64(base64) {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encodeWav(pcmBytes, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmBytes.byteLength, true);
  const out = new Uint8Array(44 + pcmBytes.byteLength);
  out.set(new Uint8Array(header), 0);
  out.set(pcmBytes, 44);
  return out;
}

export function concatPcm(chunks, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  if (!chunks.length) throw new Error('No PCM chunks to concatenate');
  const bytesPerSample = channels * (bitsPerSample / 8);
  const bytesPerSec = sampleRate * bytesPerSample;
  let totalBytes = 0;
  const segments = chunks.map((item, idx) => {
    const pauseMs = idx === chunks.length - 1 ? 0 : (item.pauseMs ?? 380);
    const pauseBytes = Math.round((pauseMs / 1000) * sampleRate) * bytesPerSample;
    const startSec = totalBytes / bytesPerSec;
    totalBytes += item.pcm.byteLength;
    const endSec = totalBytes / bytesPerSec;
    totalBytes += pauseBytes;
    return { item, pauseBytes, startSec, endSec };
  });

  const merged = new Uint8Array(totalBytes);
  let cursor = 0;
  const cues = [];
  for (const { item, pauseBytes, startSec, endSec } of segments) {
    merged.set(item.pcm, cursor);
    cursor += item.pcm.byteLength + pauseBytes;
    cues.push({ start: item.start, end: item.end, startSec, endSec });
  }
  return {
    wav: encodeWav(merged, sampleRate, channels, bitsPerSample),
    duration: totalBytes / bytesPerSec,
    sampleRate,
    cues,
  };
}

export function cueAtTime(cues, seconds) {
  if (!cues.length) return null;
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (seconds < cues[mid].startSec) hi = mid - 1;
    else if (seconds > cues[mid].endSec && mid < cues.length - 1 && seconds >= cues[mid + 1].startSec) lo = mid + 1;
    else return cues[mid];
  }
  return cues[Math.max(0, Math.min(cues.length - 1, lo))];
}

export function silentWav(durationMs = 50, sampleRate = 24000) {
  const samples = Math.max(1, Math.round((durationMs / 1000) * sampleRate));
  return encodeWav(new Uint8Array(samples * 2), sampleRate, 1, 16);
}
