// Small helpers the Jason workflows call, kept here (not inline in the YAML) so they can be tested.
//   node jason/release-tools.mjs version                       the version Jason has now
//   node jason/release-tools.mjs bump [none|patch|minor|major] raise it and write it back, print the new one
//   node jason/release-tools.mjs pubkey-config                 JSON for `--config`: the updater public key from $JASON_UPDATER_PUBKEY
//   node jason/release-tools.mjs latest-json <version> <assets.json> <setup.exe.sig>   the feed the Update button reads
// Jason's own version lives in showcase/tauri/src-tauri/tauri.jason.conf.json, never in Ken's tauri.conf.json, so
// his version changes can't conflict with ours.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONF = path.join(repoRoot, 'showcase/tauri/src-tauri/tauri.jason.conf.json');
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export const readConf = (file = CONF) => JSON.parse(fs.readFileSync(file, 'utf8'));
export const readVersion = (file = CONF) => {
  const v = readConf(file).version;
  if (!SEMVER.test(v)) throw new Error(`The version in ${file} is not like 1.2.3: ${v}`);
  return v;
};

/** 1.2.3 raised by one step: patch 1.2.4, minor 1.3.0, major 2.0.0; 'none' keeps it. */
export function bumped(version, kind = 'patch') {
  const m = SEMVER.exec(version);
  if (!m) throw new Error(`Not a version like 1.2.3: ${version}`);
  const [maj, min, pat] = m.slice(1).map(Number);
  if (kind === 'none') return version;
  if (kind === 'patch') return `${maj}.${min}.${pat + 1}`;
  if (kind === 'minor') return `${maj}.${min + 1}.0`;
  if (kind === 'major') return `${maj + 1}.0.0`;
  throw new Error(`Unknown kind of bump: ${kind}`);
}

export function bump(kind = 'patch', file = CONF) {
  const text = fs.readFileSync(file, 'utf8');
  const next = bumped(readVersion(file), kind);
  // Only the version line changes, so the file's layout stays as it is.
  fs.writeFileSync(file, text.replace(/("version"\s*:\s*")[^"]+(")/, `$1${next}$2`));
  return next;
}

/** The JSON that puts the updater's public key into the build (the key is a repository variable, not a file). */
export function pubkeyConfig(env = process.env) {
  const key = (env.JASON_UPDATER_PUBKEY ?? '').trim();
  if (!key) throw new Error('JASON_UPDATER_PUBKEY is empty: add the public key as a repository variable (see JASON.md, step 2).');
  return JSON.stringify({ plugins: { updater: { pubkey: key } } });
}

/**
 * latest.json for the in-app updater. assets is `gh release view --json assets` output: the download links go through the
 * API (api.github.com/…/assets/…), because GitHub's public release links have timed out for hours while the API kept working.
 */
export function latestJson({ version, assets, signature, now = new Date() }) {
  const file = `Jason_${version}_x64-setup.exe`;
  const asset = (assets.assets ?? assets).find((a) => a.name === file);
  if (!asset) throw new Error(`${file} is not on the release`);
  if (!asset.apiUrl) throw new Error(`${file} has no API link`);
  if (!signature || !signature.trim()) throw new Error('The installer has no signature');
  return {
    version,
    notes: `Jason ${version}`,
    pub_date: now.toISOString(),
    platforms: { 'windows-x86_64': { signature: signature.trim(), url: asset.apiUrl } },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, a, b, c] = process.argv.slice(2);
  try {
    if (cmd === 'version') console.log(readVersion());
    else if (cmd === 'bump') console.log(bump(a || 'patch'));
    else if (cmd === 'pubkey-config') console.log(pubkeyConfig());
    else if (cmd === 'latest-json') console.log(JSON.stringify(latestJson({ version: a, assets: JSON.parse(fs.readFileSync(b, 'utf8')), signature: fs.readFileSync(c, 'utf8') }), null, 2));
    else { console.error('Usage: node jason/release-tools.mjs version | bump [kind] | pubkey-config | latest-json <version> <assets.json> <sig>'); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
