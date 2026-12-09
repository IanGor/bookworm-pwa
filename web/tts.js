import { RATES, VOICES, concatWavs, cueAtTime, silentWav, splitSentences } from './tts-core.js';

const STORAGE_KEY = 'bookworm-tts';

function loadPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return {
      voice: VOICES.some(v => v.id === saved.voice) ? saved.voice : VOICES[0].id,
      rate: RATES.includes(Number(saved.rate)) ? Number(saved.rate) : 1,
    };
  } catch {
    return { voice: VOICES[0].id, rate: 1 };
  }
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function createTtsController({ getContext, onCue, onState }) {
  const prefs = loadPrefs();
  const audio = new Audio();
  audio.preload = 'auto';
  audio.playsInline = true;

  let worker = null;
  let batchId = 0;
  let active = false;
  let playing = false;
  let chunks = [];
  let cues = [];
  let currentUrl = null;
  let currentEndOffset = 0;
  let lastCueStart = -1;
  let wakeLock = null;
  let statusText = '';
  let totalExpected = 0;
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

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker('./tts-worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.batchId !== batchId) return;
      if (data.type === 'download') {
        statusText = `Загрузка голоса ${data.percent}%…`;
        emit();
      } else if (data.type === 'ready') {
        statusText = 'Подготовка озвучки…';
        emit();
      } else if (data.type === 'chunk') {
        chunks.push({
          wav: data.wav,
          start: data.start,
          end: data.end,
          paragraphBreak: data.paragraphBreak,
        });
        currentEndOffset = data.end;
        const doneCount = chunks.length;
        if (doneCount === 1) {
          const built = concatWavs(chunks);
          statusText = totalExpected > 1 ? `Читает · буфер 1/${totalExpected}` : 'Читает';
          swapAudioBlob(built.wav, built.cues, 0, true);
          emit();
        } else {
          statusText = doneCount < totalExpected
            ? `Читает · буфер ${doneCount}/${totalExpected}`
            : 'Глава готова для фона';
          emit();
        }
      } else if (data.type === 'done') {
        if (chunks.length > 1) {
          const built = concatWavs(chunks);
          const pos = audio.currentTime;
          const wasPlaying = !audio.paused;
          statusText = 'Глава готова для фона';
          swapAudioBlob(built.wav, built.cues, pos, wasPlaying);
        } else {
          statusText = '';
        }
        emit();
      } else if (data.type === 'error') {
        statusText = 'Ошибка озвучки: ' + data.message;
        playing = false;
        emit();
      }
    };
    return worker;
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
    const ctx = await getContext(explicitOffset);
    if (!ctx || !ctx.text) {
      statusText = 'Нет текста для озвучки';
      emit();
      return;
    }
    const sentences = splitSentences(ctx.text, ctx.offset);
    if (!sentences.length) {
      statusText = 'Конец книги';
      playing = false;
      emit();
      return;
    }
    active = true;
    chunks = [];
    cues = [];
    lastCueStart = -1;
    totalExpected = sentences.length;
    currentEndOffset = sentences[sentences.length - 1].end;
    batchId++;
    statusText = 'Запуск модели…';
    updateMediaSession(ctx);
    emit();
    ensureWorker().postMessage({ type: 'synthesize', batchId, voiceId: prefs.voice, sentences });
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
      worker?.postMessage({ type: 'cancel', batchId });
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
