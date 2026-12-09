import {
  GEMINI_TTS_URL,
  RATES,
  VOICES,
  buildGeminiRequest,
  concatPcm,
  cueAtTime,
  decodeBase64,
  silentWav,
  splitBlocks,
} from './tts-core.js';

const STORAGE_KEY = 'bookworm-tts';

function loadPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return {
      voice: VOICES.some(v => v.id === saved.voice) ? saved.voice : VOICES[0].id,
      rate: RATES.includes(Number(saved.rate)) ? Number(saved.rate) : 1,
      apiKey: typeof saved.apiKey === 'string' ? saved.apiKey.trim() : '',
    };
  } catch {
    return { voice: VOICES[0].id, rate: 1, apiKey: '' };
  }
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function parseSampleRate(mimeType) {
  const match = /rate=(\d+)/i.exec(mimeType ?? '');
  return match ? Number(match[1]) : 24000;
}

async function fetchGeminiPcm(text, voice, apiKey, signal) {
  const response = await fetch(GEMINI_TTS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(buildGeminiRequest(text, voice)),
    signal,
  });
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const err = await response.json();
      if (err?.error?.message) detail = err.error.message;
    } catch {}
    if (response.status === 400 || response.status === 403) {
      throw new Error('Неверный API-ключ или доступ из региона ограничен (проверьте VPN).');
    }
    if (response.status === 429) {
      throw new Error('Превышен бесплатный лимит запросов Gemini. Подождите минуту.');
    }
    throw new Error(detail);
  }
  const data = await response.json();
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const audioPart = parts.find(part => part.inlineData?.data);
  if (!audioPart) throw new Error('Gemini не вернул аудио для этого фрагмента.');
  return {
    pcm: decodeBase64(audioPart.inlineData.data),
    sampleRate: parseSampleRate(audioPart.inlineData.mimeType),
  };
}

export function createTtsController({ getContext, onCue, onState, onNeedKey }) {
  const prefs = loadPrefs();
  const audio = new Audio();
  audio.preload = 'auto';
  audio.playsInline = true;

  let batchId = 0;
  let abort = null;
  let active = false;
  let playing = false;
  let chunks = [];
  let cues = [];
  let currentUrl = null;
  let currentEndOffset = 0;
  let lastCueStart = -1;
  let wakeLock = null;
  let statusText = '';
  let primed = false;

  const savePrefs = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch {}
  };

  const emit = () => {
    onState({
      active,
      playing,
      voice: prefs.voice,
      rate: prefs.rate,
      hasKey: Boolean(prefs.apiKey),
      status: statusText,
      time: audio.duration && Number.isFinite(audio.duration)
        ? `${formatClock(audio.currentTime)} / ${formatClock(audio.duration)}`
        : '',
    });
  };

  async function acquireWakeLock() {
    if (!('wakeLock' in navigator) || wakeLock || document.hidden) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch {}
  }

  function releaseWakeLock() {
    const lock = wakeLock;
    wakeLock = null;
    if (lock) void lock.release().catch(() => {});
  }

  function updateMediaSession(meta) {
    if (!('mediaSession' in navigator)) return;
    if (meta) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: meta.chapter || meta.title || 'Bookworm',
        artist: meta.author || meta.title || 'Bookworm',
        album: meta.title || 'Bookworm',
        artwork: [
          { src: new URL('./icon-192.png', location.href).href, sizes: '192x192', type: 'image/png' },
          { src: new URL('./icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' },
        ],
      });
    }
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }

  function swapAudioBlob(wavBytes, nextCues, resumeTime = 0, shouldPlay = true) {
    const nextUrl = URL.createObjectURL(new Blob([wavBytes], { type: 'audio/wav' }));
    const oldUrl = currentUrl;
    currentUrl = nextUrl;
    cues = nextCues;
    audio.src = nextUrl;
    audio.playbackRate = prefs.rate;
    const seek = Math.max(0, resumeTime);
    const apply = () => {
      if (seek > 0 && Number.isFinite(audio.duration) && seek < audio.duration) {
        audio.currentTime = seek;
      }
      if (shouldPlay) {
        void audio.play().then(() => {
          playing = true;
          updateMediaSession();
          void acquireWakeLock();
          emit();
        }).catch(() => {});
      }
    };
    if (audio.readyState >= 1) apply();
    else audio.addEventListener('loadedmetadata', apply, { once: true });
    if (oldUrl) setTimeout(() => URL.revokeObjectURL(oldUrl), 2000);
  }

  function syncCue() {
    if (!cues.length || !active) return;
    const cue = cueAtTime(cues, audio.currentTime);
    if (cue && cue.start !== lastCueStart) {
      lastCueStart = cue.start;
      onCue(cue);
    }
    emit();
  }

  audio.addEventListener('timeupdate', syncCue);
  audio.addEventListener('play', () => {
    playing = true;
    updateMediaSession();
    void acquireWakeLock();
    emit();
  });
  audio.addEventListener('pause', () => {
    playing = false;
    updateMediaSession();
    releaseWakeLock();
    emit();
  });
  audio.addEventListener('ended', () => {
    if (active && currentEndOffset > 0 && !document.hidden) {
      void startFromOffset(currentEndOffset);
    } else {
      playing = false;
      updateMediaSession();
      releaseWakeLock();
      emit();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && active) {
      syncCue();
      if (playing) void acquireWakeLock();
    }
  });

  if ('mediaSession' in navigator) {
    const safeHandler = (action, fn) => {
      try { navigator.mediaSession.setActionHandler(action, fn); } catch {}
    };
    safeHandler('play', () => { void audio.play(); });
    safeHandler('pause', () => { audio.pause(); });
    safeHandler('seekbackward', d => seekBy(-(d?.seekOffset || 15)));
    safeHandler('seekforward', d => seekBy(d?.seekOffset || 15));
    safeHandler('nexttrack', () => { if (currentEndOffset > 0) void startFromOffset(currentEndOffset); });
  }

  function primeAudio() {
    if (primed) return;
    primed = true;
    const url = URL.createObjectURL(new Blob([silentWav(40)], { type: 'audio/wav' }));
    audio.src = url;
    void audio.play().catch(() => {});
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function startFromOffset(explicitOffset) {
    if (!prefs.apiKey) {
      statusText = 'Укажите Gemini API-ключ';
      emit();
      onNeedKey?.();
      return;
    }
    const ctx = await getContext(explicitOffset);
    if (!ctx || !ctx.text) {
      statusText = 'Нет текста для озвучки';
      emit();
      return;
    }
    const blocks = splitBlocks(ctx.text, ctx.offset);
    if (!blocks.length) {
      statusText = 'Конец книги';
      playing = false;
      emit();
      return;
    }
    abort?.abort();
    abort = new AbortController();
    const { signal } = abort;
    const myBatch = ++batchId;
    active = true;
    chunks = [];
    cues = [];
    lastCueStart = -1;
    currentEndOffset = blocks[blocks.length - 1].end;
    statusText = 'Генерация голоса…';
    updateMediaSession(ctx);
    emit();

    let sampleRate = 24000;
    try {
      for (let i = 0; i < blocks.length; i++) {
        if (myBatch !== batchId || signal.aborted) return;
        const block = blocks[i];
        const result = await fetchGeminiPcm(block.text, prefs.voice, prefs.apiKey, signal);
        if (myBatch !== batchId || signal.aborted) return;
        sampleRate = result.sampleRate;
        chunks.push({ pcm: result.pcm, start: block.start, end: block.end });
        if (i === 0) {
          const built = concatPcm(chunks, sampleRate);
          statusText = blocks.length > 1 ? `Читает · буфер 1/${blocks.length}` : 'Готово для фона';
          swapAudioBlob(built.wav, built.cues, 0, true);
        } else {
          const built = concatPcm(chunks, sampleRate);
          const pos = audio.currentTime;
          const wasPlaying = !audio.paused;
          statusText = i + 1 < blocks.length
            ? `Читает · буфер ${i + 1}/${blocks.length}`
            : 'Глава готова для фона';
          swapAudioBlob(built.wav, built.cues, pos, wasPlaying);
        }
        emit();
      }
    } catch (error) {
      if (signal.aborted || myBatch !== batchId) return;
      statusText = error instanceof Error ? error.message : String(error);
      playing = false;
      emit();
    }
  }

  function seekBy(deltaSec) {
    if (!Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + deltaSec));
    syncCue();
  }

  return {
    voices: VOICES,
    rates: RATES,
    get prefs() { return { ...prefs }; },
    get isActive() { return active; },
    async togglePlay() {
      if (!prefs.apiKey) {
        statusText = 'Укажите Gemini API-ключ';
        emit();
        onNeedKey?.();
        return;
      }
      primeAudio();
      if (!active || !currentUrl) {
        await startFromOffset();
      } else if (audio.paused) {
        await audio.play();
      } else {
        audio.pause();
      }
    },
    seekBy,
    setApiKey(key) {
      prefs.apiKey = String(key ?? '').trim();
      savePrefs();
      statusText = prefs.apiKey ? 'Ключ сохранён — нажмите ▶' : 'Укажите Gemini API-ключ';
      emit();
    },
    setVoice(voiceId) {
      if (!VOICES.some(v => v.id === voiceId) || prefs.voice === voiceId) return;
      prefs.voice = voiceId;
      savePrefs();
      if (active) {
        primeAudio();
        const cue = cueAtTime(cues, audio.currentTime);
        void startFromOffset(cue?.start);
      } else {
        emit();
      }
    },
    setRate(rate) {
      const value = Number(rate);
      if (!Number.isFinite(value)) return;
      prefs.rate = value;
      savePrefs();
      audio.playbackRate = value;
      emit();
    },
    stop() {
      batchId++;
      abort?.abort();
      abort = null;
      audio.pause();
      audio.removeAttribute('src');
      if (currentUrl) {
        URL.revokeObjectURL(currentUrl);
        currentUrl = null;
      }
      chunks = [];
      cues = [];
      active = false;
      playing = false;
      statusText = '';
      releaseWakeLock();
      updateMediaSession();
      emit();
    },
  };
}
