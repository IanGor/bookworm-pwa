export const VOICES = [
  { id: 'ru_RU-ruslan-medium', label: 'Руслан (муж.)' },
  { id: 'ru_RU-dmitri-medium', label: 'Дмитрий (муж.)' },
  { id: 'ru_RU-denis-medium', label: 'Денис (муж.)' },
  { id: 'ru_RU-irina-medium', label: 'Ирина (жен.)' },
];

export const RATES = [0.85, 1, 1.15, 1.3, 1.5, 1.75];

const ABBREV = /(?:^|[\s(])(?:т\.д|т\.п|т\.е|и т\.д|и т\.п|г|гг|см|стр|гл|проф|акад|ул|д|кв|им|р|руб|коп|[А-ЯЁA-Z])\.$/;

export function splitSentences(text, fromOffset = 0, maxChars = 4200, maxCount = 36) {
  const sentences = [];
  const limit = Math.min(text.length, fromOffset + maxChars);
  let cursor = Math.max(0, fromOffset);
  while (cursor < text.length && /\s/.test(text[cursor])) cursor++;

  let start = cursor;
  let totalChars = 0;

  const pushChunk = (end, paragraphBreak) => {
    let s = start;
    let e = end;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (e <= s) return;
    const raw = text.slice(s, e).replace(/\s+/g, ' ');
    if (!/[А-ЯЁа-яёA-Za-z0-9]/.test(raw)) return;
    sentences.push({ start: s, end: e, text: raw, paragraphBreak });
    totalChars += raw.length;
  };

  for (let i = cursor; i < text.length && sentences.length < maxCount; i++) {
    const ch = text[i];
    const next = text[i + 1] ?? '';
    const length = i - start;

    if (ch === '\n') {
      pushChunk(i, true);
      start = i + 1;
      if (i >= limit && sentences.length > 0) break;
      continue;
    }

    const sentenceEnd = (ch === '.' || ch === '!' || ch === '?' || ch === '…') &&
      (!next || /[\s»"')\]]/.test(next));
    if (sentenceEnd) {
      let end = i + 1;
      while (end < text.length && /[»"')\]…!?]/.test(text[end])) end++;
      const piece = text.slice(start, end);
      if (ch === '.' && length < 40 && ABBREV.test(piece)) continue;
      pushChunk(end, text[end] === '\n');
      start = end;
      i = end - 1;
      if ((end >= limit || totalChars >= maxChars) && sentences.length > 0) break;
      continue;
    }

    if (length >= 240 && (ch === ',' || ch === ';' || ch === ':' || ch === '—') && /\s/.test(next)) {
      pushChunk(i + 1, false);
      start = i + 1;
      if (totalChars >= maxChars && sentences.length > 0) break;
    }
  }

  if (sentences.length < maxCount && start < text.length && (totalChars < maxChars || sentences.length === 0)) {
    pushChunk(Math.min(text.length, start + Math.max(400, maxChars - totalChars)), true);
  }

  return sentences;
}

function parseWav(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 44) throw new Error('Invalid WAV buffer');
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const id = String.fromCharCode(
      view.getUint8(offset), view.getUint8(offset + 1),
      view.getUint8(offset + 2), view.getUint8(offset + 3),
    );
    const size = view.getUint32(offset + 4, true);
    if (id === 'data') {
      const dataEnd = Math.min(view.byteLength, offset + 8 + size);
      return { channels, sampleRate, bitsPerSample, pcm: new Uint8Array(buffer, offset + 8, dataEnd - (offset + 8)) };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error('WAV data chunk not found');
}

export function encodeWav(pcmBytes, sampleRate = 22050, channels = 1, bitsPerSample = 16) {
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

export function concatWavs(chunks) {
  if (!chunks.length) throw new Error('No WAV chunks to concatenate');
  const parsed = chunks.map(chunk => ({ ...chunk, ...parseWav(chunk.wav) }));
  const { sampleRate, channels, bitsPerSample } = parsed[0];
  const bytesPerSample = channels * (bitsPerSample / 8);
  const bytesPerSec = sampleRate * bytesPerSample;

  let totalBytes = 0;
  const segments = parsed.map((item, idx) => {
    const pauseMs = idx === parsed.length - 1 ? 0 : (item.pauseMs ?? (item.paragraphBreak ? 420 : 220));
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

export function silentWav(durationMs = 50, sampleRate = 22050) {
  const samples = Math.max(1, Math.round((durationMs / 1000) * sampleRate));
  return encodeWav(new Uint8Array(samples * 2), sampleRate, 1, 16);
}
