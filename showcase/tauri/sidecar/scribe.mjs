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

// The model that reads takes. Measured on a real key (tools/check-gemini-stt.mjs): gemini-3.8-flash takes about 26 s
// for 7 s of audio even with thinking off, so a faster one can be named in settings.json as "speechModel" until the
// default is chosen from measurements.
export const STT_MODEL = 'gemini-3.8-flash';
export const sttModelId = (v) => (typeof v === 'string' && /^gemini-[a-z0-9][a-z0-9.-]{1,60}$/.test(v) ? v : STT_MODEL);
// How long one request may take, and how long the whole take may (key, request and a retry). A take of a minute can
// need a while, so these are generous; the helper waits a little longer still (CLOUD_WAIT in voice-win).
const TIMEOUT = 30_000;
export const SCRIBE_DEADLINE = 35_000;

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

export const scribePrompt = (lang) => `Transcribe this audio word for word in ${STT_LANGS[sttLangId(lang)]}, written in that language's own script. `
  + 'Do not translate, summarise, answer or add anything. Reply with the transcript only; if nobody speaks, reply with nothing.';

export const scribeRequest = (wav, lang, { thinking = true } = {}) => ({
  contents: [{ parts: [{ text: scribePrompt(lang) }, { inline_data: { mime_type: 'audio/wav', data: Buffer.from(wav).toString('base64') } }] }],
  // Thinking off: it only adds time to a job that is copying down what was said.
  generationConfig: { temperature: 0, ...(thinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
});

const waited = (ms) => (ms >= 1000 ? `${Math.round(ms / 1000)} s` : `${ms} ms`);
const fail = (code, message, status, detail) => Object.assign(new Error(message), { code, status, detail });
// What goes in a log or back to the helper: short, and never a key (Google's own messages don't carry one, but be sure).
export const scrub = (v) => String(v ?? '').replace(/AIza[0-9A-Za-z_-]{16,}/g, '[key]').replace(/\s+/g, ' ').trim().slice(0, 200);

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
  let r = await post(true);
  let said = null;
  if (!r.ok) said = await r.json().then((j) => j?.error?.message).catch(() => null);
  // Some models don't take the thinking setting, and a few only say "invalid argument": any 400 that isn't about the
  // key is asked again once without it (a 400 for another reason fails the same way, quickly, and is reported).
  if (!r.ok && r.status === 400 && !/api key/i.test(said ?? '')) {
    r = await post(false);
    said = r.ok ? null : await r.json().then((j) => j?.error?.message).catch(() => null);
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
 * `deadline` ms, with { text, ms } or { error, ms } (the error is a code: key, store, limit, network, timeout, service; `detail` says more: the HTTP status and Google's message, or why the connection failed),
 * so the helper is never left waiting and can read the take on this computer instead.
 * log(data) gets one small object per step (never the key or the words), to find where a take stopped.
 */
export async function readTake({ getKey, pcm, lang = 'auto', log = () => {}, transcribe = geminiTranscribe, model = STT_MODEL, deadline = SCRIBE_DEADLINE, requestTimeout = TIMEOUT, now = Date.now } = {}) {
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
    log({ phase: 'request', model, wavBytes: wav.length, ms: ms() });
    const text = await transcribe({ key, wav, lang, model, timeout: requestTimeout, signal: ac.signal });
    log({ phase: 'response', chars: text.length, ms: ms(), ...(over ? { late: true } : {}) }); // late: nobody was waiting any more
    return { text };
  })();
  work.catch(() => {}); // a failure after the deadline has been answered already
  try {
    return { ...(await Promise.race([work, late])), ms: ms() };
  } catch (e) {
    over = true;
    ac.abort();
    const code = e?.code && e.code !== 'aborted' ? e.code : 'service';
    const detail = scrub(e?.detail ?? e?.message);
    log({ phase: 'failed', code, status: e?.status ?? null, detail, ms: ms() });
    return { error: code, detail, ms: ms() };
  } finally {
    clearTimeout(timer);
  }
}
