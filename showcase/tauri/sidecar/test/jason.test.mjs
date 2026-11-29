// Jason: the branding, the release helpers, the merge script and the settings that make it a separate app. Run: npm test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILES, brand, brandText, keep } from '../../../../jason/brand.mjs';
import { bump, bumped, latestJson, pubkeyConfig, readConf, readVersion } from '../../../../jason/release-tools.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const read = (rel, base = root) => fs.readFileSync(path.join(base, rel), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jason-test-'));

// ---------- the branding: what is renamed ----------
const b = (s) => brandText(s).text;
assert.equal(b('.title("Roamies")'), '.title("Jason")', 'window names');
assert.equal(b('"Quit Roamies"'), '"Quit Jason"');
assert.equal(b("{ id: 'quit', label: 'Quit Roamies' },"), "{ id: 'quit', label: 'Quit Jason' },", 'a closing quote stays a quote');
assert.equal(b('Install Roamies ${v} and restart'), 'Install Jason ${v} and restart');
assert.equal(b('<h1 id="title">Roamies</h1>'), '<h1 id="title">Jason</h1>');
assert.equal(b('"/v", "Roamies", "/t"'), '"/v", "Jason", "/t"', 'the Startup entry');
assert.equal(b('Welcome to Roamies'), 'Welcome to Jason');
assert.equal(b('in the Roamies panel any time.'), 'in the Jason panel any time.');
assert.equal(b("a desktop companion in Roamies ${VERSION}, an app by Ken Kai (Mac"), 'a desktop companion in Jason ${VERSION}, an app built on Roamies by Ken Kai (Mac', 'the credit stays');

// ... and what is not: paths, the wake word, fonts, folders, the credit, comments.
for (const keepIt of [
  '~/Roamies/Data/logs', 'C:\\Users\\me\\Roamies\\Data', 'Roamies.app', '/Applications/Roamies.app/', 'roamies.exe', 'Roamies.exe',
  'Say “Hey Roamies” to talk', 'hi Roamies', "const DEFAULT_WAKE_NAME = 'Roamies';", "`Hey ${v.wakeName || 'Roamies'}`", 'leave empty for Roamies',
  'font-family: "Roamies Arabic";', "const SUBDIR = 'Roamies Sync';", 'home.join("Roamies").join("Data")', "{ 'user-agent': 'Roamies' }",
  "'Creator of Roamies'", '// Roamies is answering: the wake word waits', '/// Roamies never shows up in its own screenshots', ' * Roamies draws here', 'RoamiesSnap', 'RoamiesWin',
]) assert.equal(b(keepIt), keepIt, `left alone: ${keepIt}`);
assert.equal(b('https://github.com/KenKaiii/Roamies'), 'https://github.com/bardiachatgpt-sudo/Masmasak', 'the source link is this repository');
assert.equal(b('github.com/KenKaiii/Roamies/issues'), 'github.com/bardiachatgpt-sudo/Masmasak/issues');
assert.equal(keep('x ', ' Arabic'), true);
assert.equal(keep('"', '"'), false, 'a double-quoted name is shown to people');
// Doing it twice changes nothing more.
for (const s of ['.title("Roamies")', 'Roamies 1.2 is ready', 'github.com/KenKaiii/Roamies']) assert.equal(b(b(s)), b(s));

// ---------- the branding on the real files ----------
const copy = tmp();
for (const rel of Object.keys(FILES)) { fs.mkdirSync(path.dirname(path.join(copy, 'showcase', rel)), { recursive: true }); fs.copyFileSync(path.join(root, 'showcase', rel), path.join(copy, 'showcase', rel)); }
const report = brand({ root: copy, write: false });
assert.deepEqual(report.filter((r) => r.problem), [], 'every file has the changes the rules expect (if this fails, upstream changed a file the branding depends on)');
assert.equal(report.length, Object.keys(FILES).length);
brand({ root: copy, write: true });
const branded = (rel) => read(path.join('showcase', rel), copy);
const main = branded('tauri/src-tauri/src/main.rs');
assert.equal(main.match(/\.title\("Jason"\)/g).length, 2, 'two window names');
assert.match(main, /\.title\(if chat \{ "Get to know you" \} else \{ "Welcome to Jason" \}\)/);
assert.match(main, /"Restart Jason"/);
assert.match(main, /"Quit Jason"/);
assert.match(main, /"Starting Jason…"/);
assert.match(main, /\.tooltip\("Jason"\)/, 'the tray name');
assert.match(main, /"\/v", "Jason", "\/t", "REG_SZ"/, 'the Startup entry is Jason\'s own');
assert.match(main, /home\.join\("Roamies"\)\.join\("Data"\)/, 'the data folder keeps its name');
assert.match(main, /Applications\/Roamies\.app/, 'and so does the Mac app path');
assert.match(branded('panel/index.html'), /<h1 id="title">Jason<\/h1>/);
assert.match(branded('panel/index.html'), /<title>Jason<\/title>/);
assert.match(branded('onboarding/index.html'), /<title>Welcome to Jason<\/title>/);
assert.match(branded('tauri/sidecar/about.mjs'), /aboutRoamies = \(o\) => `Jason: /, 'About: the function keeps its name, the text says Jason');
assert.match(branded('tauri/sidecar/sidekick.mjs'), /label: 'Quit Jason'/);
assert.match(branded('tauri/sidecar/sidekick.mjs'), /const UPDATE_REPO = 'bardiachatgpt-sudo\/Masmasak'/);
const panel = branded('panel/panel.js');
assert.match(panel, /Hey \$\{v\.wakeName \|\| 'Roamies'\}/, 'the wake word keeps its default');
assert.match(panel, /Creator of Roamies/, 'the credit to Ken Kai stays');
assert.match(panel, /https:\/\/github\.com\/bardiachatgpt-sudo\/Masmasak/);
assert.ok(!/\bRoamies\b(?! Arabic)/.test(branded('panel/index.html')), 'no Roamies left in the panel page');
// The second pass finds nothing to do.
const again = brand({ root: copy, write: true });
assert.equal(again.reduce((n, r) => n + r.count, 0), 0, 'branding twice changes nothing');
// And the real checkout is untouched by all this.
assert.match(read('showcase/tauri/src-tauri/src/main.rs'), /\.title\("Roamies"\)/, 'the repository keeps Ken\'s names');

// ---------- Jason is its own app ----------
const jason = readConf();
const ken = JSON.parse(read('showcase/tauri/src-tauri/tauri.conf.json'));
assert.equal(jason.productName, 'Jason');
assert.notEqual(jason.identifier, ken.identifier, 'its own identifier, so it never clashes with Roamies');
assert.match(jason.identifier, /^[A-Za-z0-9.-]+$/, 'a valid identifier');
assert.ok(!/roamies/i.test(jason.identifier) && !/kenkai/i.test(jason.identifier));
assert.match(readVersion(), /^\d+\.\d+\.\d+$/);
assert.ok(jason.plugins.updater.endpoints.length >= 1);
for (const e of jason.plugins.updater.endpoints) assert.match(e, /bardiachatgpt-sudo\/Masmasak/, 'updates come from this repository');
assert.ok(!JSON.stringify(jason).includes('KenKaiii'), 'nothing points at Ken\'s releases');
assert.equal(jason.plugins.updater.pubkey, undefined, 'the public key is a repository variable, added at build time');
assert.notEqual(ken.plugins.updater.pubkey, undefined);
assert.equal(ken.productName, 'Roamies', 'Ken\'s own file is not edited');

// ---------- the release helpers ----------
assert.equal(bumped('1.0.9'), '1.0.10');
assert.equal(bumped('1.4.9', 'minor'), '1.5.0');
assert.equal(bumped('1.4.9', 'major'), '2.0.0');
assert.equal(bumped('1.4.9', 'none'), '1.4.9');
assert.throws(() => bumped('1.4'), /Not a version/);
assert.throws(() => bumped('1.4.9', 'huge'), /Unknown kind/);
{
  const f = path.join(tmp(), 'conf.json');
  fs.copyFileSync(path.join(root, 'showcase/tauri/src-tauri/tauri.jason.conf.json'), f);
  const before = fs.readFileSync(f, 'utf8');
  const next = bump('patch', f);
  assert.equal(next, bumped(readVersion(), 'patch'));
  assert.equal(fs.readFileSync(f, 'utf8'), before.replace(`"version": "${readVersion()}"`, `"version": "${next}"`), 'only the version line changed');
  assert.equal(bump('none', f), next);
}
assert.throws(() => pubkeyConfig({}), /JASON_UPDATER_PUBKEY/);
assert.throws(() => pubkeyConfig({ JASON_UPDATER_PUBKEY: '   ' }), /JASON_UPDATER_PUBKEY/);
assert.deepEqual(JSON.parse(pubkeyConfig({ JASON_UPDATER_PUBKEY: ' dW50cnVzdGVk\n' })), { plugins: { updater: { pubkey: 'dW50cnVzdGVk' } } });
{
  const assets = { assets: [{ name: 'Jason_1.0.1_x64-setup.exe', apiUrl: 'https://api.github.com/repos/o/r/releases/assets/11' }, { name: 'Jason_1.0.1_x64-setup.exe.sig', apiUrl: 'https://api.github.com/repos/o/r/releases/assets/12' }] };
  const feed = latestJson({ version: '1.0.1', assets, signature: 'SIG\n', now: new Date('2026-11-29T00:00:00Z') });
  assert.deepEqual(feed, { version: '1.0.1', notes: 'Jason 1.0.1', pub_date: '2026-11-29T00:00:00.000Z', platforms: { 'windows-x86_64': { signature: 'SIG', url: 'https://api.github.com/repos/o/r/releases/assets/11' } } });
  assert.throws(() => latestJson({ version: '1.0.2', assets, signature: 'SIG' }), /not on the release/);
  assert.throws(() => latestJson({ version: '1.0.1', assets, signature: ' ' }), /no signature/);
}

// ---------- the workflows ----------
const wf = (name) => read(`.github/workflows/${name}`);
const release = wf('jason-release.yml');
assert.match(release, /--config tauri\.jason\.conf\.json/);
assert.match(release, /jason\/release-tools\.mjs pubkey-config/);
assert.match(release, /TAURI_SIGNING_PRIVATE_KEY: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY \}\}/);
assert.match(release, /node jason\/brand\.mjs apply/);
assert.match(release, /Jason_\$\{VER\}_x64-setup\.exe/);
assert.match(release, /gh release edit "\$TAG" --draft=false --latest/);
assert.ok(release.indexOf('Test sidecar') < release.indexOf('brand.mjs apply'), 'tests run before the texts are branded');
assert.ok(release.indexOf('Smoke test the Windows installer') < release.indexOf('Publish the release'), 'nothing is published before the installer was tried');
assert.ok(!/KenKaiii/.test(release), 'the release never touches Ken\'s repository');
const sync = wf('jason-sync.yml');
assert.match(sync, /cron:/);
assert.match(sync, /KenKaiii\/Roamies\.git/);
assert.match(sync, /status == 'conflict'/);
assert.match(sync, /steps\.decide\.outputs\.ok == 'false'/);
assert.match(sync, /gh workflow run jason-release\.yml --ref main/);
assert.ok(sync.indexOf("outputs.ok == 'false'") < sync.indexOf("outputs.ok == 'true'"));
assert.ok(!/persist-credentials: true/.test(sync));
assert.match(wf('jason-release-now.yml'), /gh workflow run jason-release\.yml --ref main/);

// ---------- the merge script, on a made-up Roamies and a made-up fork ----------
if (process.platform !== 'win32') {
  const sh = path.join(root, 'jason/sync-merge.sh');
  const run = (cwd, ...args) => execFileSync(args[0], args.slice(1), { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GITHUB_OUTPUT: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const status = (cwd, url) => /status=(\w+)/.exec(run(cwd, 'bash', sh, url))[1];
  const w = tmp();
  const ken = path.join(w, 'ken'), fork = path.join(w, 'fork');
  fs.mkdirSync(ken);
  run(ken, 'git', 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(ken, 'app.txt'), 'title Roamies\nversion 1\nline3\n');
  run(ken, 'git', 'add', '.'); run(ken, 'git', 'commit', '-qm', 'base');
  run(w, 'git', 'clone', '-q', ken, fork);
  fs.writeFileSync(path.join(fork, 'app.txt'), 'title Roamies\nversion 1\nline3\nJASON ADDED\n');
  run(fork, 'git', 'commit', '-qam', 'our change');
  assert.equal(status(fork, ken), 'uptodate', 'nothing new from Ken');
  assert.equal(run(fork, 'git', 'tag', '--list').trim(), '', 'no tags come across');
  // Ken adds a file: it merges, and our change is still there.
  fs.writeFileSync(path.join(ken, 'other.txt'), 'x\n');
  run(ken, 'git', 'add', '.'); run(ken, 'git', 'commit', '-qm', 'ken: new file'); run(ken, 'git', 'tag', 'v9.9.9');
  assert.equal(status(fork, ken), 'merged');
  assert.match(run(fork, 'git', 'rev-parse', '--abbrev-ref', 'HEAD').trim(), /^sync\/upstream-\d{8}-[0-9a-f]+$/);
  assert.match(fs.readFileSync(path.join(fork, 'app.txt'), 'utf8'), /JASON ADDED/, 'our changes are kept');
  assert.ok(fs.existsSync(path.join(fork, 'other.txt')), 'and Ken\'s arrive');
  assert.equal(run(fork, 'git', 'tag', '--list').trim(), '', 'Ken\'s version tags do not come across');
  assert.equal(status(fork, ken), 'uptodate', 'once merged, nothing more to do');
  // A change on the same lines on both sides: a conflict, and nothing is left half done.
  run(fork, 'git', 'checkout', '-q', 'main'); run(fork, 'git', 'branch', '-q', '-D', run(fork, 'git', 'branch', '--list', 'sync/*').trim());
  fs.writeFileSync(path.join(ken, 'app.txt'), 'title Roamies\nversion 1\nline3 KEN\n');
  run(ken, 'git', 'commit', '-qam', 'ken edits line 3');
  fs.writeFileSync(path.join(fork, 'app.txt'), 'title Roamies\nversion 1\nline3 MINE\n');
  run(fork, 'git', 'commit', '-qam', 'mine edits line 3');
  assert.equal(status(fork, ken), 'conflict');
  assert.equal(run(fork, 'git', 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main', 'back where it started');
  assert.equal(run(fork, 'git', 'status', '--porcelain').trim(), '', 'a clean checkout');
  assert.equal(run(fork, 'git', 'branch', '--list', 'sync/*').trim(), '', 'no leftover branch');
  assert.match(fs.readFileSync(path.join(fork, 'app.txt'), 'utf8'), /MINE/);
}

console.log('jason ok');
