// Speech to text through Gemini (the user's own AI Studio key), for languages the local Parakeet model doesn't know,
// Persian first. The key is passed in by the caller (it lives in the system's secret store, never in a file or a log),
// and so is the audio: this module only builds the request and reads the answer.
import { GEMINI_API } from './gemini.mjs';

// Which engine recognises talking on Windows and Linux: 'local' (Parakeet on this computer, the default; nothing
// leaves it) or 'gemini' (the recording goes to Google).
export const STT_ENGINES = ['local', 'gemini'];
export const STT_DEFAULT_ENGINE = 'local';
export const sttEngineId = (v) => (STT_ENGINES.includes(v) ? v : STT_DEFAULT_ENGINE);

// The languages that can be picked on Windows and Linux (macOS has its own list, with Apple's recognisers).
// The names are what the model is told, so it writes the language in its own script.
export const STT_LANGS = {
  auto: 'whatever language is spoken',
  'en-US': 'English',
  'fa-IR': 'Persian (Farsi)',
  'ar-SA': 'Arabic',
  'he-IL': 'Hebrew',
  'es-ES': 'Spanish',
  'fr-FR': 'French',
  'de-DE': 'German',
  'it-IT': 'Italian',
  'pt-BR': 'Portuguese',
  'ja-JP': 'Japanese',
  'ko-KR': 'Korean',
  'zh-CN': 'Chinese',
  'hi-IN': 'Hindi',
};
export const sttLangId = (v) => (Object.hasOwn(STT_LANGS, v) ? v : 'auto');

// What Parakeet TDT 0.6B v3 reads (the base language codes). Picking anything else with the local engine would
// give wrong text, so the panel points the user to Gemini then. 'auto' and English are fine either way.
export const LOCAL_LANGS = ['bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it', 'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv', 'ru', 'uk'];
export const localCanRead = (lang) => sttLangId(lang) === 'auto' || LOCAL_LANGS.includes(sttLangId(lang).split('-')[0]);

// The model that reads takes, and the one tried when it fails. Measured on a real key with a Farsi recording
// (tools/check-gemini-stt.mjs): gemini-3.5-flash-lite 0.8 s and right; gemini-3.8-flash 6 to 27 s; 3.6-flash 15 s;
// 3.5-flash 20 s. "speechModel" in settings.json names another one to try first.
export const STT_MODEL = 'gemini-3.5-flash-lite';
export const STT_BACKUP = 'gemini-3.8-flash';
export const sttModelId = (v) => (typeof v === 'string' && /^gemini-[a-z0-9][a-z0-9.-]{1,60}$/.test(v) ? v : STT_MODEL);
// How long one request may take, and how long the whole take may (key, request and a retry). A take of a minute can
// need a while, so these are generous; the helper waits a little longer still (CLOUD_WAIT in voice-win).
const TIMEOUT = 30_000;
export const SCRIBE_DEADLINE = 35_000;
// The first model gets this long when there is a backup to turn to (it answers in about a second when it works).
const FIRST_TIMEOUT = 15_000;
// A model that was rate limited or overloaded is left alone this long, so the next takes go straight to the backup.
const COOL_MS = 60_000;
// What failures hand the take to the backup model: limits, overload and other service errors, and no answer in time.
// Not a refused key (the backup has the same key), a missing key or a lost connection.
const FALL_BACK = new Set(['limit', 'service', 'timeout']);
const cooling = new Map(); // model -> when it may be tried again
const variantOf = new Map(); // model -> which way of asking worked last (index in ATTEMPTS)
export const resetScribeMemory = () => { cooling.clear(); variantOf.clear(); };

/** 16-bit little-endian mono PCM (what the voice helper sends) in a WAV, the form Gemini takes inline. */
export function wavFromPcm16(pcm, rate = 16000) {
  const n = pcm.length - (pcm.length % 2), buf = Buffer.alloc(44 + n);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n, 40);
  Buffer.from(pcm.buffer ?? pcm, pcm.byteOffset ?? 0, n).copy(buf, 44);
  return buf;
}

/** Float samples (-1..1) as the same WAV. */
export function wavFromSamples(samples, rate = 16000) {
  const pcm = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), i * 2);
  return wavFromPcm16(pcm, rate);
}

// People who speak Persian (or Arabic, Hindi...) often drop English words into a sentence, or switch for whole ones. The model
// is told to expect that and to write each word in the script of the language it was said in, so "meeting" stays in Latin
// letters instead of being spelled out in Persian script.
export const scribePrompt = (lang) => {
  const id = sttLangId(lang), name = STT_LANGS[id];
  const mixed = id === 'auto'
    ? 'The speaker may use any language, or a mix of languages: write down whatever language is spoken. '
    : id === 'en-US'
      ? 'The speaker speaks English. '
      : `The speaker mostly speaks ${name}, but may also speak English, or a mix of the two. `;
  const script = id === 'auto' || id === 'en-US' ? '' : `${name} words are written in their own script. `;
  return `${mixed}Transcribe this audio word for word. Write each word in the script of the language it was actually spoken in: `
    + `English words stay in Latin letters and are never spelled phonetically in another script. ${script}`
    + 'Do not translate, summarise, answer or add anything. Reply with the transcript only; if nobody speaks, reply with nothing.';
};

// Thinking only adds time to a job that is copying down what was said. Models differ in how it is turned down: most take
// a budget of 0, some take no setting at all, and some only a level.
const THINKING = { true: { thinkingConfig: { thinkingBudget: 0 } }, minimal: { thinkingConfig: { thinkingLevel: 'minimal' } } };
const ATTEMPTS = [true, false, 'minimal'];
export const scribeRequest = (wav, lang, { thinking = true } = {}) => ({
  contents: [{ parts: [{ text: scribePrompt(lang) }, { inline_data: { mime_type: 'audio/wav', data: Buffer.from(wav).toString('base64') } }] }],
  generationConfig: { temperature: 0, ...(THINKING[thinking] ?? {}) },
});

const waited = (ms) => (ms >= 1000 ? `${Math.round(ms / 1000)} s` : `${ms} ms`);
const fail = (code, message, status, detail) => Object.assign(new Error(message), { code, status, detail });
// What goes in a log or back to the helper: short, and never a key (Google's own messages don't carry one, but be sure).
export const scrub = (v, max = 200) => String(v ?? '').replace(/AIza[0-9A-Za-z_-]{16,}/g, '[key]').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * One recording (a WAV) to text. Throws an error with a code: 'key' (the key was refused), 'limit' (rate limited),
 * 'network' (unreachable or timed out) or 'service' (Google answered with something else). Never includes the key.
 */
export async function geminiTranscribe({ key, wav, lang = 'auto', model = STT_MODEL, fetchImpl = fetch, timeout = TIMEOUT, signal } = {}) {
  if (!key) throw fail('key', 'No Gemini key');
  // One clock for the whole call, a retry included.
  const clock = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
  const post = async (thinking) => {
    try {
      return await fetchImpl(`${GEMINI_API}/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify(scribeRequest(wav, lang, { thinking })),
        signal: clock,
      });
    } catch (e) {
      if (signal?.aborted) throw fail('aborted', 'Stopped');
      // Waiting too long and not getting through are different problems: the first says Google was slow to answer.
      if (e?.name === 'TimeoutError') throw fail('timeout', `No answer in ${waited(timeout)}`, undefined, `no answer in ${waited(timeout)}`);
      throw fail('network', 'Could not reach Gemini', undefined, scrub(e?.cause?.code ?? e?.cause?.message ?? e?.message));
    }
  };
  // Ask the way that worked last for this model; after a 400 that isn't about the key, the next way (a model that says only
  // "invalid argument" is told apart from a bad request by trying the others, which fail as quickly).
  let i = variantOf.get(model) ?? 0, r, said = null;
  for (;; i++) {
    r = await post(ATTEMPTS[i]);
    if (r.ok) { variantOf.set(model, i); break; }
    said = await r.json().then((j) => j?.error?.message).catch(() => null);
    if (!(r.status === 400 && !/api key/i.test(said ?? '') && i + 1 < ATTEMPTS.length)) break;
  }
  if (!r.ok) {
    // A bad key is a 400 ("API_KEY_INVALID") as well as a 401 or 403.
    const detail = scrub(`HTTP ${r.status}${said ? `: ${said}` : ''}`);
    if (r.status === 401 || r.status === 403 || (r.status === 400 && /api key/i.test(said ?? ''))) throw fail('key', 'Gemini refused the key', r.status, detail);
    if (r.status === 429) throw fail('limit', 'Gemini is rate limiting (the free allowance may be used up for now)', r.status, detail);
    throw fail('service', `Gemini: ${said ?? `error ${r.status}`}`, r.status, detail);
  }
  const body = await r.json().catch(() => null);
  const parts = body?.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('').split(/\s+/).filter(Boolean).join(' ');
}

const coded = (code, message) => Object.assign(new Error(message), { code });

/**
 * One take from the voice helper, start to finish: the key, the request, the answer. Always resolves, in at most
 * `deadline` ms, with { text, model, ms } or { error, detail, ms } (the error is a code: key, store, limit, network, timeout,
 * service; `detail` says more: the HTTP status and Google's message, or why the connection failed), so the helper is never
 * left waiting and can read the take on this computer instead.
 * The first model reads the take; if it is rate limited, overloaded, errors or is too slow, the backup does (a model that
 * was rate limited or overloaded is skipped for a minute). A refused key, a missing key or a lost connection don't switch.
 * log(data) gets one small object per step (never the key or the words), to find where a take stopped.
 */
export async function readTake({ getKey, pcm, lang = 'auto', log = () => {}, transcribe = geminiTranscribe, model = STT_MODEL, backup = STT_BACKUP, deadline = SCRIBE_DEADLINE, requestTimeout = TIMEOUT, now = Date.now } = {}) {
  const t0 = now();
  const ms = () => now() - t0;
  const ac = new AbortController();
  let timer, over = false;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(coded('timeout', 'Gemini took too long')), deadline); });
  const work = (async () => {
    log({ phase: 'received', pcmBytes: pcm.length, lang: sttLangId(lang) });
    let key;
    try { key = await getKey(); } catch { throw coded('store', 'The key could not be read'); }
    log({ phase: 'key', found: !!key, ms: ms() });
    if (!key) throw coded('key', 'No Gemini key');
    const wav = wavFromPcm16(pcm);
    // The first model, then the backup; one that was just rate limited or overloaded is skipped for a while.
    const all = [model, ...(backup && backup !== model ? [backup] : [])];
    const ready = all.filter((m) => (cooling.get(m) ?? 0) <= now());
    const models = ready.length ? ready : all;
    let firstFailure = null;
    for (const [i, m] of models.entries()) {
      const left = deadline - ms() - 1000; // keep a second to answer in
      if (i > 0 && left < 3000) break;
      const last = i === models.length - 1;
      log({ phase: 'request', model: m, wavBytes: wav.length, ms: ms() });
      try {
        const text = await transcribe({ key, wav, lang, model: m, timeout: last ? Math.min(requestTimeout, Math.max(left, 1000)) : Math.min(requestTimeout, FIRST_TIMEOUT), signal: ac.signal });
        log({ phase: 'response', model: m, ...(m !== all[0] ? { backup: true } : {}), chars: text.length, ms: ms(), ...(over ? { late: true } : {}) }); // late: nobody was waiting any more
        return { text, model: m };
      } catch (e) {
        if (e?.code === 'limit' || e?.status >= 500) cooling.set(m, now() + COOL_MS);
        log({ phase: 'model_failed', model: m, code: e?.code ?? 'service', status: e?.status ?? null, detail: scrub(e?.detail ?? e?.message), ms: ms() });
        if (!FALL_BACK.has(e?.code) || last) {
          // Both failed: say so for both, so the log shows what each one answered.
          if (firstFailure) e.detail = scrub(`${firstFailure.model}: ${firstFailure.detail}; ${m}: ${e.detail ?? e.message}`, 320);
          throw e;
        }
        firstFailure ??= { model: m, detail: scrub(e?.detail ?? e?.message, 120) };
      }
    }
    throw coded('timeout', 'Gemini took too long'); // no time was left for the backup
  })();
  work.catch(() => {}); // a failure after the deadline has been answered already
  try {
    return { ...(await Promise.race([work, late])), ms: ms() };
  } catch (e) {
    over = true;
    ac.abort();
    const code = e?.code && e.code !== 'aborted' ? e.code : 'service';
    const detail = scrub(e?.detail ?? e?.message, 320);
    log({ phase: 'failed', code, status: e?.status ?? null, detail, ms: ms() });
    return { error: code, detail, ms: ms() };
  } finally {
    clearTimeout(timer);
  }
}
