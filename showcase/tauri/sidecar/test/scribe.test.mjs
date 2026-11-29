// Speech to text through Gemini, and the language and engine picks on Windows and Linux. Run: npm test
import assert from 'node:assert/strict';
import { GEMINI_API } from '../gemini.mjs';
import { LOCAL_LANGS, STT_BACKUP, STT_DEFAULT_ENGINE, STT_ENGINES, STT_LANGS, STT_MODEL, SCRIBE_DEADLINE, geminiTranscribe, localCanRead, readTake, resetScribeMemory, scribePrompt, scribeRequest, sttEngineId, sttLangId, sttModelId, wavFromPcm16, wavFromSamples } from '../scribe.mjs';

// The local engine is the default, and anything unknown falls back to it.
assert.equal(STT_DEFAULT_ENGINE, 'local');
assert.deepEqual(STT_ENGINES, ['local', 'gemini']);
assert.equal(sttEngineId('gemini'), 'gemini');
assert.equal(sttEngineId(undefined), 'local');
assert.equal(sttEngineId('whisper'), 'local', 'not offered yet');

// Persian is a choice; odd values become automatic.
assert.ok(Object.hasOwn(STT_LANGS, 'fa-IR'));
assert.equal(sttLangId('fa-IR'), 'fa-IR');
assert.equal(sttLangId('xx-XX'), 'auto');
assert.equal(sttLangId('__proto__'), 'auto');
assert.equal(sttLangId(undefined), 'auto');

// The local model reads European languages, not Persian.
assert.ok(LOCAL_LANGS.includes('en') && LOCAL_LANGS.includes('de') && !LOCAL_LANGS.includes('fa'));
assert.equal(localCanRead('auto'), true);
assert.equal(localCanRead('en-US'), true);
assert.equal(localCanRead('fr-FR'), true);
assert.equal(localCanRead('fa-IR'), false);
assert.equal(localCanRead('ja-JP'), false);

// A WAV: 16-bit mono at the given rate, samples clamped.
const wav = wavFromSamples(new Float32Array([0, 0.5, -0.5, 2, -2]), 16000);
assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
assert.equal(wav.readUInt16LE(22), 1, 'mono');
assert.equal(wav.readUInt32LE(24), 16000);
assert.equal(wav.readUInt16LE(34), 16, '16 bits');
assert.equal(wav.readUInt32LE(40), 10, 'five samples, two bytes each');
assert.equal(wav.length, 54);
assert.equal(wav.readInt16LE(44), 0);
assert.equal(wav.readInt16LE(46), 16384);
assert.equal(wav.readInt16LE(50), 32767, 'clamped');
assert.equal(wav.readInt16LE(52), -32767, 'clamped');

// The helper sends 16-bit PCM: the same WAV, and a stray odd byte is dropped.
{
  const pcm = Buffer.alloc(10);
  [0, 16384, -16383, 32767, -32767].forEach((x, i) => pcm.writeInt16LE(x, i * 2));
  assert.equal(wavFromPcm16(pcm).equals(wav), true, 'the same bytes as from float samples');
  assert.equal(wavFromPcm16(Buffer.concat([pcm, Buffer.from([7])])).length, 54, 'an odd byte is dropped');
  assert.equal(wavFromPcm16(new Uint8Array(pcm)).length, 54, 'a plain byte array works too');
  assert.equal(wavFromPcm16(Buffer.alloc(0)).readUInt32LE(40), 0, 'silence is an empty WAV');
}

// The request names the language and carries the audio, and says to change nothing.
assert.match(scribePrompt('fa-IR'), /Persian \(Farsi\)/);
assert.match(scribePrompt('fa-IR'), /own script/);
assert.match(scribePrompt('nonsense'), /whatever language is spoken/);
assert.match(scribePrompt('fa-IR'), /Do not translate/);
// Mixed speech: mostly the chosen language, some English; each word in the script of the language it was said in.
assert.match(scribePrompt('fa-IR'), /mostly speaks Persian \(Farsi\), but may also speak English, or a mix of the two/);
assert.match(scribePrompt('fa-IR'), /English words stay in Latin letters and are never spelled phonetically/);
assert.match(scribePrompt('fa-IR'), /script of the language it was actually spoken in/);
assert.match(scribePrompt('fa-IR'), /Persian \(Farsi\) words are written in their own script/);
assert.match(scribePrompt('ja-JP'), /mostly speaks Japanese, but may also speak English/);
assert.match(scribePrompt('auto'), /any language, or a mix of languages/);
assert.ok(!/mostly speaks/.test(scribePrompt('auto')) && !/mostly speaks/.test(scribePrompt('en-US')), 'no "mostly X, also English" for auto or English');
assert.match(scribePrompt('en-US'), /speaks English\./);
assert.match(scribePrompt('nonsense'), /any language, or a mix/);
const req = scribeRequest(wav, 'fa-IR');
assert.equal(req.contents[0].parts[1].inline_data.mime_type, 'audio/wav');
assert.equal(Buffer.from(req.contents[0].parts[1].inline_data.data, 'base64').equals(wav), true);
assert.equal(req.generationConfig.temperature, 0);
assert.deepEqual(req.generationConfig.thinkingConfig, { thinkingBudget: 0 }, 'thinking off: it only adds time');
assert.equal(scribeRequest(wav, 'fa-IR', { thinking: false }).generationConfig.thinkingConfig, undefined);

// The fast model first, the slower one as the backup.
assert.equal(STT_MODEL, 'gemini-3.5-flash-lite');
assert.equal(STT_BACKUP, 'gemini-3.8-flash');

// The model: the app's pick, or a Gemini model named in settings; anything odd is ignored.
assert.equal(sttModelId(''), STT_MODEL);
assert.equal(sttModelId(undefined), STT_MODEL);
assert.equal(sttModelId('gemini-3.8-flash-lite'), 'gemini-3.8-flash-lite');
assert.equal(sttModelId('gemini-2.5-flash'), 'gemini-2.5-flash');
assert.equal(sttModelId('gpt-4o'), STT_MODEL);
assert.equal(sttModelId('gemini-3.8-flash/../../x'), STT_MODEL);
assert.equal(sttModelId('models/gemini-3.8-flash?key=1'), STT_MODEL);

// Time to answer: a take can take a while (26 s was measured), so the limits fit that, and the helper waits longer still.
assert.ok(SCRIBE_DEADLINE >= 30_000 && SCRIBE_DEADLINE <= 45_000);

// A fake Google.
const answer = (parts) => ({ candidates: [{ content: { parts } }] });
const fake = (status, body) => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: status < 300, status, json: async () => { if (body instanceof Error) throw body; return body; } }; };
  return { fetchImpl, calls };
};

// It reads the text back, in Persian script, with the key in a header and never in the address or the body.
{
  const { fetchImpl, calls } = fake(200, answer([{ text: ' سلام،  حالت ' }, { text: 'چطوره؟\n' }]));
  const text = await geminiTranscribe({ key: 'AIza-secret', wav, lang: 'fa-IR', fetchImpl });
  assert.equal(text, 'سلام، حالت چطوره؟');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${GEMINI_API}/models/${STT_MODEL}:generateContent`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'AIza-secret');
  assert.ok(!calls[0].url.includes('AIza-secret'), 'the key is not in the address');
  assert.ok(!calls[0].init.body.includes('AIza-secret'), 'the key is not in the body');
  assert.match(JSON.parse(calls[0].init.body).contents[0].parts[0].text, /Persian/);
}

// A model that refuses the thinking setting is asked again without it, and the way that worked is remembered.
resetScribeMemory();
{
  const bodies = [];
  const fetchImpl = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return bodies.length === 1
      ? { ok: false, status: 400, json: async () => ({ error: { message: 'Thinking budget is not supported for this model.' } }) }
      : { ok: true, status: 200, json: async () => answer([{ text: 'سلام' }]) };
  };
  assert.equal(await geminiTranscribe({ key: 'k', wav, fetchImpl }), 'سلام');
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].generationConfig.thinkingConfig, { thinkingBudget: 0 });
  assert.equal(bodies[1].generationConfig.thinkingConfig, undefined);
  resetScribeMemory();
  // A plain "invalid argument" is asked the other ways too (no setting, then a level), and if all fail it is reported.
  let n = 0;
  const other = await geminiTranscribe({ key: 'k', wav, fetchImpl: async () => { n++; return { ok: false, status: 400, json: async () => ({ error: { message: 'Request contains an invalid argument.' } }) }; } }).catch((e) => e);
  assert.equal(n, 3, 'budget 0, then no setting, then a level');
  assert.equal(other.code, 'service');
  assert.equal(other.detail, 'HTTP 400: Request contains an invalid argument.');
  // A model that wants a level: the third way works, and the next take goes straight to it.
  resetScribeMemory();
  const sent = [];
  const levelOnly = async (u, init) => {
    const b = JSON.parse(init.body);
    sent.push(b.generationConfig.thinkingConfig ?? null);
    return b.generationConfig.thinkingConfig?.thinkingLevel ? { ok: true, status: 200, json: async () => answer([{ text: 'ok' }]) } : { ok: false, status: 400, json: async () => ({ error: { message: 'Request contains an invalid argument.' } }) };
  };
  await geminiTranscribe({ key: 'k', wav, fetchImpl: levelOnly });
  assert.deepEqual(sent, [{ thinkingBudget: 0 }, null, { thinkingLevel: 'minimal' }]);
  sent.length = 0;
  await geminiTranscribe({ key: 'k', wav, fetchImpl: levelOnly });
  assert.deepEqual(sent, [{ thinkingLevel: 'minimal' }], 'remembered: no wasted tries');
  resetScribeMemory();
  // A refused key is not retried, and neither is anything that isn't a 400.
  n = 0;
  const badKey = await geminiTranscribe({ key: 'k', wav, fetchImpl: async () => { n++; return { ok: false, status: 400, json: async () => ({ error: { message: 'API key not valid. Please pass a valid API key.' } }) }; } }).catch((e) => e);
  assert.equal(n, 1);
  assert.equal(badKey.code, 'key');
  n = 0;
  await geminiTranscribe({ key: 'k', wav, fetchImpl: async () => { n++; return { ok: false, status: 404, json: async () => ({ error: { message: 'model not found' } }) }; } }).catch(() => {});
  assert.equal(n, 1);
  // A different model goes in the address.
  const urls = [];
  await geminiTranscribe({ key: 'k', wav, model: 'gemini-3.8-flash-lite', fetchImpl: async (u) => { urls.push(u); return { ok: true, status: 200, json: async () => answer([{ text: 'x' }]) }; } });
  assert.equal(urls[0], `${GEMINI_API}/models/gemini-3.8-flash-lite:generateContent`);
}

// Silence or a blocked answer is empty text, not an error.
assert.equal(await geminiTranscribe({ key: 'k', wav, fetchImpl: fake(200, { candidates: [{ finishReason: 'SAFETY' }] }).fetchImpl }), '');
assert.equal(await geminiTranscribe({ key: 'k', wav, fetchImpl: fake(200, {}).fetchImpl }), '');
assert.equal(await geminiTranscribe({ key: 'k', wav, fetchImpl: fake(200, answer([{ inline_data: {} }])).fetchImpl }), '');

// Failures carry a code, and never the key.
const codeOf = async (opts) => geminiTranscribe({ key: 'AIza-secret', wav, ...opts }).then(() => null, (e) => e);
{
  const no = await codeOf({ key: '', fetchImpl: fake(200, {}).fetchImpl });
  assert.equal(no.code, 'key', 'no key');
  for (const status of [401, 403]) assert.equal((await codeOf({ fetchImpl: fake(status, { error: { message: 'no' } }).fetchImpl })).code, 'key');
  assert.equal((await codeOf({ fetchImpl: fake(400, { error: { message: 'API key not valid. Please pass a valid API key.' } }).fetchImpl })).code, 'key');
  assert.equal((await codeOf({ fetchImpl: fake(400, { error: { message: 'Unsupported audio' } }).fetchImpl })).code, 'service', 'a 400 that is not the key');
  const limit = await codeOf({ fetchImpl: fake(429, { error: { message: 'quota' } }).fetchImpl });
  assert.equal(limit.code, 'limit');
  assert.match(limit.message, /rate limiting/);
  const broke = await codeOf({ fetchImpl: fake(500, new Error('not json')).fetchImpl });
  assert.equal(broke.code, 'service');
  assert.equal(broke.status, 500);
  const offline = await codeOf({ fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(offline.code, 'network');
  // What's in the detail: the HTTP status and Google's words; the reason a connection failed; never a key.
  assert.equal(limit.detail, 'HTTP 429: quota');
  assert.equal(broke.detail, 'HTTP 500');
  assert.equal(offline.detail, 'fetch failed');
  const reset = await codeOf({ fetchImpl: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) }); } });
  assert.equal(reset.detail, 'ECONNRESET', 'the real reason, not just "fetch failed"');
  const leaky = await codeOf({ fetchImpl: fake(400, { error: { message: 'bad request for AIzaSyA1234567890abcdefghij and more' } }).fetchImpl });
  assert.ok(!/AIza/.test(leaky.detail) && /\[key\]/.test(leaky.detail), 'a key in Google\'s message is hidden');
  for (const e of [no, limit, broke, offline]) assert.ok(!/AIza-secret/.test(e.message), 'the key is never in an error');
}

// Stopping it is its own code, and a hung request times out.
{
  const ctl = new AbortController();
  const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason)));
  const p = codeOf({ fetchImpl: hang, signal: ctl.signal });
  ctl.abort();
  assert.equal((await p).code, 'aborted');
  // (AbortSignal.timeout doesn't keep Node alive by itself, so the test does.)
  const alive = setInterval(() => {}, 1000);
  const slow = await codeOf({ fetchImpl: hang, timeout: 20 });
  assert.equal(slow.code, 'timeout', 'no answer in time is not "network"');
  assert.equal(slow.detail, 'no answer in 20 ms');
  clearInterval(alive);
}

// readTake: a take from the voice helper, start to finish. It always answers, in time, and logs where it got to.
{
  resetScribeMemory();
  const alive = setInterval(() => {}, 1000); // (timers that run out are what's tested: keep Node alive for them)
  const pcm = Buffer.alloc(3200);
  const never = () => new Promise(() => {});
  const run = async (opts) => {
    const logs = [];
    const r = await readTake({ pcm, lang: 'fa-IR', model: 'gemini-3.8-flash-lite', backup: null, log: (d) => logs.push(d), deadline: 60, requestTimeout: 40, ...opts });
    return { r, logs, phases: logs.map((l) => l.phase) };
  };

  let seen;
  const ok = await run({ getKey: async () => 'AIza-secret', transcribe: async (o) => { seen = o; return 'سلام دنیا'; } });
  assert.equal(ok.r.text, 'سلام دنیا');
  assert.equal(ok.r.error, undefined);
  assert.deepEqual(ok.phases, ['received', 'key', 'request', 'response']);
  assert.equal(seen.key, 'AIza-secret');
  assert.equal(seen.lang, 'fa-IR');
  assert.equal(seen.wav.toString('ascii', 0, 4), 'RIFF', 'the PCM went out as a WAV');
  assert.equal(seen.wav.length, 44 + pcm.length);
  assert.equal(seen.timeout, 40, 'the request has its own, shorter timeout');
  assert.equal(seen.model, 'gemini-3.8-flash-lite', 'the model reaches the request');
  assert.equal(ok.logs[2].model, 'gemini-3.8-flash-lite', 'and the log');
  assert.equal(ok.logs[0].pcmBytes, 3200);
  assert.equal(ok.logs[1].found, true);

  // No key, or a store that can't be read: an answer at once, so the take is read on this PC.
  const nokey = await run({ getKey: async () => null, transcribe: never });
  assert.equal(nokey.r.error, 'key');
  assert.deepEqual(nokey.phases, ['received', 'key', 'failed']);
  assert.equal((await run({ getKey: async () => { throw new Error('keychain locked'); }, transcribe: never })).r.error, 'store');

  // Errors from Gemini keep their code and status.
  const limited = await run({ getKey: async () => 'k', transcribe: async () => { throw Object.assign(new Error('x'), { code: 'limit', status: 429 }); } });
  assert.equal(limited.r.error, 'limit');
  assert.equal(limited.logs.at(-1).status, 429);
  assert.equal(limited.logs.at(-1).detail, 'x', 'the log carries the reason');
  assert.equal(limited.r.detail, 'x');
  assert.equal((await run({ getKey: async () => 'k', transcribe: async () => { throw new Error('boom'); } })).r.error, 'service');

  // Nothing hangs the helper: a key that never comes, or a request that never answers, ends at the deadline.
  const t = Date.now();
  const stuckKey = await run({ getKey: never, transcribe: never });
  assert.equal(stuckKey.r.error, 'timeout');
  assert.ok(Date.now() - t < 1000, 'answered at the deadline, not later');
  assert.deepEqual(stuckKey.phases, ['received', 'failed']);
  let aborted = false;
  const stuckRequest = await run({ getKey: async () => 'k', transcribe: ({ signal }) => new Promise(() => signal.addEventListener('abort', () => { aborted = true; })) });
  assert.equal(stuckRequest.r.error, 'timeout');
  assert.ok(aborted, 'the request is cancelled when it is given up on');
  assert.ok(stuckRequest.r.ms >= 50);

  // An answer that comes after the deadline changes nothing; the log notes it as late.
  let release;
  const slow = await run({ getKey: async () => 'k', transcribe: () => new Promise((res) => { release = () => res('too late'); }) });
  assert.equal(slow.r.error, 'timeout');
  const n = slow.logs.length;
  release();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(slow.r.error, 'timeout', 'the answer already given stands');
  assert.deepEqual(slow.logs.slice(n).map((l) => [l.phase, l.late]), [['response', true]], 'it is only noted in the log, as late');

  // The backup: when the first model can't, the second reads the take.
  {
    resetScribeMemory();
    const calls = [];
    let t = 1_000_000;
    const clock = () => t;
    const fails = (code, status, detail) => Object.assign(new Error(code), { code, status, detail });
    const FAST = 'gemini-3.5-flash-lite', SLOW = 'gemini-3.8-flash';
    const both = (first, second = async () => 'سلام') => async (o) => { calls.push([o.model, o.timeout]); return o.model === FAST ? first(o) : second(o); };
    const go = (transcribe, extra = {}) => run({ getKey: async () => 'k', model: FAST, backup: SLOW, now: clock, transcribe, deadline: 60_000, requestTimeout: 30_000, ...extra });

    // Fine: only the first is asked, and it is given 15 s (a backup is waiting).
    const fine = await go(both(async () => 'سلام'));
    assert.equal(fine.r.text, 'سلام');
    assert.equal(fine.r.model, FAST);
    assert.deepEqual(calls.map((c) => c[0]), [FAST]);
    assert.equal(calls[0][1], 15_000);

    // Rate limited: the backup reads it, and the log says so.
    calls.length = 0;
    const limited = await go(both(async () => { throw fails('limit', 429, 'HTTP 429: quota'); }));
    assert.equal(limited.r.text, 'سلام');
    assert.equal(limited.r.model, SLOW);
    assert.deepEqual(calls.map((c) => c[0]), [FAST, SLOW]);
    assert.deepEqual(limited.phases, ['received', 'key', 'request', 'model_failed', 'request', 'response']);
    assert.equal(limited.logs.find((l) => l.phase === 'model_failed').code, 'limit');
    assert.equal(limited.logs.at(-1).backup, true);

    // Cooling off: the next takes (within a minute) go straight to the backup; after it, the first is tried again.
    calls.length = 0;
    await go(both(async () => { throw new Error('should not be asked'); }));
    assert.deepEqual(calls.map((c) => c[0]), [SLOW], 'skipped while cooling off');
    t += 61_000;
    calls.length = 0;
    await go(both(async () => 'سلام'));
    assert.deepEqual(calls.map((c) => c[0]), [FAST], 'back to the first after a minute');

    // Overloaded (503), any other service error (404, 400), and too slow: all hand over. Only 5xx and limits cool off.
    for (const [err, cools] of [[fails('service', 503, 'HTTP 503: high demand'), true], [fails('service', 404, 'HTTP 404: gone'), false], [fails('service', 400, 'HTTP 400: bad'), false], [fails('timeout', undefined, 'no answer in 15 s'), false]]) {
      resetScribeMemory();
      calls.length = 0;
      const r = (await go(both(async () => { throw err; }))).r;
      assert.equal(r.text, 'سلام', err.detail);
      assert.deepEqual(calls.map((c) => c[0]), [FAST, SLOW]);
      calls.length = 0;
      await go(both(async () => { throw err; }));
      assert.equal(calls.length, cools ? 1 : 2, `${err.detail}: ${cools ? 'left alone for a while' : 'tried again next time'}`);
    }
    resetScribeMemory();

    // No switch for a refused key, a lost connection or a missing key: the backup would fail the same way.
    for (const err of [fails('key', 403, 'HTTP 403'), fails('network', undefined, 'ECONNRESET')]) {
      calls.length = 0;
      const r = (await go(both(async () => { throw err; }))).r;
      assert.equal(r.error, err.code);
      assert.deepEqual(calls.map((c) => c[0]), [FAST]);
    }

    // Both fail: the answer is the backup's, and the detail has what each said.
    calls.length = 0;
    const bad = await go(both(async () => { throw fails('limit', 429, 'HTTP 429: quota'); }, async () => { throw fails('service', 503, 'HTTP 503: high demand'); }));
    assert.equal(bad.r.error, 'service');
    assert.match(bad.r.detail, /gemini-3\.5-flash-lite: HTTP 429: quota; gemini-3\.8-flash: HTTP 503: high demand/);
    assert.equal(bad.phases.filter((p) => p === 'model_failed').length, 2);
    resetScribeMemory();

    // The backup only gets what time is left: none (under 3 s) and it isn't tried.
    calls.length = 0;
    let clk = 0;
    const slowFirst = await go(both(async () => { clk += 56_500; throw fails('timeout', undefined, 'no answer'); }), { now: () => clk, deadline: 60_000 });
    assert.equal(slowFirst.r.error, 'timeout');
    assert.deepEqual(calls.map((c) => c[0]), [FAST], 'no time left for the backup');
    resetScribeMemory();
    calls.length = 0;
    clk = 0;
    await go(both(async () => { clk += 20_000; throw fails('timeout', undefined, 'no answer'); }), { now: () => clk, deadline: 60_000 });
    assert.equal(calls[1][0], SLOW);
    assert.equal(calls[1][1], 30_000, 'the backup gets the rest, up to the usual limit');
    resetScribeMemory();
    calls.length = 0;
    clk = 0;
    await go(both(async () => { clk += 40_000; throw fails('timeout', undefined, 'no answer'); }), { now: () => clk, deadline: 60_000 });
    assert.equal(calls[1][1], 19_000, 'the rest of the time, less a second to answer in');

    // No backup (or the same model named twice): one try.
    resetScribeMemory();
    calls.length = 0;
    await go(both(async () => { throw fails('limit', 429, 'quota'); }), { backup: null });
    await go(both(async () => { throw fails('limit', 429, 'quota'); }), { backup: FAST });
    assert.equal(calls.length, 2);
    resetScribeMemory();
  }

  // The log has sizes and timings only: never the key or the words.
  const text = JSON.stringify([...ok.logs, ...limited.logs, ...stuckRequest.logs]);
  assert.ok(!text.includes('AIza-secret') && !text.includes('سلام'));
  clearInterval(alive);
}

console.log('scribe ok');
