let session = null;
let currentVoice = null;
let activeBatch = 0;
let piperMod = null;

const WASM_PATHS = {
  onnxWasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/',
  piperData: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.data',
  piperWasm: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.wasm',
};

async function ensureSession(voiceId, batchId) {
  if (session && currentVoice === voiceId) return session;
  piperMod ??= await import('./tts/piper-tts-web.js');
  session = await piperMod.TtsSession.create({
    voiceId,
    wasmPaths: WASM_PATHS,
    progress: event => {
      if (batchId !== activeBatch) return;
      const percent = event.total ? Math.min(100, Math.round(event.loaded * 100 / event.total)) : 0;
      self.postMessage({ type: 'download', batchId, percent, voiceId });
    },
  });
  currentVoice = voiceId;
  return session;
}

self.onmessage = async ({ data }) => {
  if (data.type === 'cancel') {
    activeBatch = data.batchId ?? activeBatch + 1;
    return;
  }
  if (data.type !== 'synthesize') return;
  const { batchId, voiceId, sentences } = data;
  activeBatch = batchId;
  try {
    const tts = await ensureSession(voiceId, batchId);
    if (batchId !== activeBatch) return;
    self.postMessage({ type: 'ready', batchId, voiceId });
    for (let index = 0; index < sentences.length; index++) {
      if (batchId !== activeBatch) return;
      const sentence = sentences[index];
      const blob = await tts.predict(sentence.text);
      if (batchId !== activeBatch) return;
      const wav = await blob.arrayBuffer();
      self.postMessage({
        type: 'chunk',
        batchId,
        index,
        total: sentences.length,
        start: sentence.start,
        end: sentence.end,
        paragraphBreak: sentence.paragraphBreak,
        wav,
      }, [wav]);
    }
    if (batchId === activeBatch) self.postMessage({ type: 'done', batchId });
  } catch (error) {
    if (batchId === activeBatch) {
      self.postMessage({ type: 'error', batchId, message: error instanceof Error ? error.message : String(error) });
    }
  }
};
