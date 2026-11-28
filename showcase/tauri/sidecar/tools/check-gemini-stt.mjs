// Tries the Gemini speech request the way Roamies sends it, and a few variants, and prints how long each takes.
// Usage (Git Bash, from the sidecar folder):  GEMINI_API_KEY=your-key node tools/check-gemini-stt.mjs [recording.wav|.mp3|.flac|.ogg|.aac]
// Without a recording it uses 7 seconds of a quiet tone (the answer will be empty; the timing still counts).
import fs from 'node:fs';
const KEY = process.env.GEMINI_API_KEY;
if (!KEY) { console.log('Set GEMINI_API_KEY first (see the usage line at the top).'); process.exit(1); }
const API = 'https://generativelanguage.googleapis.com/v1beta';
const MODEL = process.env.MODEL || 'gemini-3.8-flash';
const file = process.argv[2];
const MIME = { wav: 'audio/wav', mp3: 'audio/mp3', flac: 'audio/flac', ogg: 'audio/ogg', aac: 'audio/aac', m4a: 'audio/aac' };
let bytes, mime = 'audio/wav';
if (file) { bytes = fs.readFileSync(file); mime = MIME[file.split('.').pop().toLowerCase()] || 'audio/wav'; }
else {
  const n = 16000 * 7, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24); buf.writeUInt32LE(32000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / 16000 * 2 * Math.PI * 220) * 2000), 44 + i * 2);
  bytes = buf;
}
console.log(`Audio: ${(bytes.length / 1024).toFixed(0)} KB (${mime}), model: ${MODEL}, node ${process.version}\n`);
const prompt = 'Transcribe this audio word for word, written in the language\'s own script. Do not translate, summarise, answer or add anything. Reply with the transcript only; if nobody speaks, reply with nothing.';
const body = (extra = {}) => JSON.stringify({ contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: bytes.toString('base64') } }] }], generationConfig: { temperature: 0, ...extra } });
const head = { 'x-goog-api-key': KEY, 'content-type': 'application/json' };
const short = (s) => String(s ?? '').replace(/AIza[0-9A-Za-z_-]{16,}/g, '[key]').replace(/\s+/g, ' ').slice(0, 160);

async function call(label, url, payload, stream = false) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { method: 'POST', headers: head, body: payload, signal: AbortSignal.timeout(45000) });
    const first = Date.now() - t0;
    const text = await r.text();
    const total = Date.now() - t0;
    let said = '', used = '';
    try {
      const parts = stream ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5))) : [JSON.parse(text)];
      said = parts.map((p) => p.candidates?.[0]?.content?.parts?.map((x) => x.text ?? '').join('') ?? '').join('');
      const u = parts.at(-1)?.usageMetadata;
      if (u) used = ` thinking tokens: ${u.thoughtsTokenCount ?? 0}, output tokens: ${u.candidatesTokenCount ?? '?'}`;
      if (!r.ok) said = `ERROR ${short(parts[0]?.error?.message ?? text)}`;
    } catch { said = short(text); }
    console.log(`${label}\n   HTTP ${r.status}, first byte ${first} ms, done ${total} ms,${used}\n   says: ${short(said) || '(nothing)'}\n`);
  } catch (e) {
    console.log(`${label}\n   FAILED after ${Date.now() - t0} ms: ${e.name} ${e.cause?.code ?? ''} ${short(e.cause?.message ?? e.message)}\n`);
  }
}

// 1. Is this model on the list for this key, and does it do generateContent?
try {
  const t0 = Date.now();
  const r = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': KEY }, signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  const all = j.models ?? [];
  const mine = all.find((m) => m.name === `models/${MODEL}`);
  if (!r.ok) console.log(`Model list: HTTP ${r.status}: ${short(j.error?.message)}`);
  else console.log(`Model list: HTTP ${r.status} in ${Date.now() - t0} ms, ${all.length} models. ${MODEL}: ${mine ? `found (${(mine.supportedGenerationMethods || []).join(', ')})` : 'NOT in this key\'s list'}`);
  console.log('Flash models that do generateContent:', all.filter((m) => /flash/.test(m.name) && (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', '')).join(', ') || '(none)', '\n');
} catch (e) { console.log(`Model list FAILED: ${e.name} ${e.cause?.code ?? ''} ${short(e.message)}\n`); }

// 2. The request as Roamies sends it, then variants.
await call('A. As Roamies sends it', `${API}/models/${MODEL}:generateContent`, body());
await call('B. With thinking turned down (thinkingLevel minimal)', `${API}/models/${MODEL}:generateContent`, body({ thinkingConfig: { thinkingLevel: 'minimal' } }));
await call('C. With thinking off (thinkingBudget 0)', `${API}/models/${MODEL}:generateContent`, body({ thinkingConfig: { thinkingBudget: 0 } }));
await call('D. Streamed (streamGenerateContent)', `${API}/models/${MODEL}:streamGenerateContent?alt=sse`, body(), true);
console.log('Done. Send me this whole output.');
