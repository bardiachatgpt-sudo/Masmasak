// Times the Gemini speech request for several models and says which is fastest and reads Farsi well.
// Usage (Git Bash, from the sidecar folder):
//   GEMINI_API_KEY=your-key EXPECT="سلام حال شما چطور است" node tools/check-gemini-stt.mjs my-recording.wav
// - the recording: a .wav, .mp3, .flac, .ogg or .aac of you saying the EXPECT sentence (without one, 7 s of a tone is
//   used: the timing still counts, the words don't)
// - EXPECT: what you said; each model is scored on how many of its words it got
// - MODELS: a comma list to try instead of the default ones (names as in the key's list, without "models/")
// Each model is asked with thinking turned off in the ways models differ on: thinkingBudget 0, no setting at all, then
// thinkingLevel minimal and low. The first way that works is shown, and every refusal is printed in full.
// The key is only read from the environment: it isn't written anywhere.
import fs from 'node:fs';
const KEY = process.env.GEMINI_API_KEY;
if (!KEY) { console.log('Set GEMINI_API_KEY first (see the usage at the top of this file).'); process.exit(1); }
const API = 'https://generativelanguage.googleapis.com/v1beta';
const CANDIDATES = (process.env.MODELS || 'gemini-3.5-flash-lite,gemini-flash-lite-latest,gemini-3.5-flash,gemini-3.6-flash,gemini-3.7-flash,gemini-3.8-flash').split(',').map((s) => s.trim()).filter(Boolean);
const EXPECT = process.env.EXPECT || '';
const file = process.argv[2];
const MIME = { wav: 'audio/wav', mp3: 'audio/mp3', flac: 'audio/flac', ogg: 'audio/ogg', aac: 'audio/aac', m4a: 'audio/mp4' };
let bytes, mime = 'audio/wav';
if (file) { bytes = fs.readFileSync(file); mime = MIME[file.split('.').pop().toLowerCase()] || 'audio/wav'; }
else {
  const n = 16000 * 7, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24); buf.writeUInt32LE(32000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / 16000 * 2 * Math.PI * 220) * 2000), 44 + i * 2);
  bytes = buf;
}
console.log(`Audio: ${(bytes.length / 1024).toFixed(0)} KB (${mime})${file ? '' : ' (a tone: only the timing means anything)'}, node ${process.version}\n`);
const prompt = 'Transcribe this audio word for word, written in the language\'s own script. Do not translate, summarise, answer or add anything. Reply with the transcript only; if nobody speaks, reply with nothing.';
const VARIANTS = [['thinkingBudget 0', { thinkingConfig: { thinkingBudget: 0 } }], ['no thinking setting', {}], ['thinkingLevel minimal', { thinkingConfig: { thinkingLevel: 'minimal' } }], ['thinkingLevel low', { thinkingConfig: { thinkingLevel: 'low' } }]];
const body = (extra) => JSON.stringify({ contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: bytes.toString('base64') } }] }], generationConfig: { temperature: 0, ...extra } });
const head = { 'x-goog-api-key': KEY, 'content-type': 'application/json' };
const short = (s, n = 160) => String(s ?? '').replace(/AIza[0-9A-Za-z_-]{16,}/g, '[key]').replace(/\s+/g, ' ').slice(0, n);
const norm = (s) => s.normalize('NFKC').replace(/[\p{P}\p{S}]/gu, ' ').toLowerCase().split(/\s+/).filter(Boolean);
const score = (said) => { const want = norm(EXPECT), got = new Set(norm(said)); return want.length ? Math.round(100 * want.filter((w) => got.has(w)).length / want.length) : null; };

async function once(model, only) {
  const t0 = Date.now(), refused = [];
  for (const [name, extra] of only ? [only] : VARIANTS) {
    try {
      const r = await fetch(`${API}/models/${model}:generateContent`, { method: 'POST', headers: head, body: body(extra), signal: AbortSignal.timeout(60000) });
      const j = await r.json().catch(() => null);
      if (r.status === 400 && !/api key/i.test(j?.error?.message ?? '')) { refused.push(`${name}: ${short(j?.error?.message, 300)}${j?.error?.details ? ` ${short(JSON.stringify(j.error.details), 300)}` : ''}`); continue; }
      const ms = Date.now() - t0;
      if (!r.ok) return { ms, error: `HTTP ${r.status}: ${short(j?.error?.message, 300)}`, refused };
      const said = (j?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
      return { ms, said, thinking: j?.usageMetadata?.thoughtsTokenCount ?? 0, variant: [name, extra], refused };
    } catch (e) { return { ms: Date.now() - t0, error: `${e.name} ${e.cause?.code ?? ''} ${short(e.cause?.message ?? e.message)}`, refused }; }
  }
  return { ms: Date.now() - t0, error: 'every way of asking got HTTP 400', refused };
}

let listed = null;
try {
  const r = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': KEY }, signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  if (!r.ok) console.log(`Model list: HTTP ${r.status}: ${short(j.error?.message)}\n`);
  else listed = new Set((j.models ?? []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', '')));
} catch (e) { console.log(`Model list FAILED: ${e.name} ${e.cause?.code ?? ''} ${short(e.message)}\n`); }

const results = [];
for (const model of CANDIDATES) {
  if (listed && !listed.has(model)) { console.log(`${model}: not on this key's list, skipped`); continue; }
  const first = await once(model);
  const runs = [first];
  if (!first.error && first.ms < 20000) runs.push(await once(model, first.variant)); // a second run, the way that worked
  for (const f of first.refused) console.log(`   (refused: ${f})`);
  for (const [i, r] of runs.entries()) {
    console.log(`${model} run ${i + 1}: ${r.error ? `FAILED after ${r.ms} ms, ${r.error}` : `${(r.ms / 1000).toFixed(1)} s, thinking tokens ${r.thinking}, worked with: ${r.variant[0]}${EXPECT ? `, ${score(r.said)}% of the words right` : ''}\n   says: ${short(r.said) || '(nothing)'}`}`);
  }
  const good = runs.filter((r) => !r.error);
  if (good.length) results.push({ model, secs: Math.min(...good.map((r) => r.ms)) / 1000, score: EXPECT ? Math.max(...good.map((r) => score(r.said))) : null, said: good[0].said });
  console.log('');
}
console.log('Summary (fastest first):');
for (const r of results.sort((a, b) => a.secs - b.secs)) console.log(`  ${r.model.padEnd(26)} ${r.secs.toFixed(1)} s${r.score == null ? '' : `   ${r.score}% of words right`}`);
const best = results.find((r) => r.score == null ? file : r.score >= 80);
console.log(best ? `\nFastest that did well: ${best.model}. To use it, put "speechModel": "${best.model}" in settings.json (see the message I sent), or tell me.` : '\nNone did well enough to recommend (or no recording/EXPECT was given).');
console.log('\nSend me this whole output.');
