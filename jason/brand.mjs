// Jason's branding. The code keeps its own name (roamies) so merging Ken Kai's Roamies stays free of conflicts; this
// script changes only what people can read, in the build's working copy, right before the app is built. Nothing it does is
// committed. After each upstream merge the same rules run again, so new texts Ken adds are branded too.
//
//   node jason/brand.mjs apply     brand the files in this checkout (the release build does this)
//   node jason/brand.mjs check     say what would change and fail if the rules no longer fit the code (CI does this)
//
// What it changes: the word "Roamies" in texts people read (window and tray names, menus, the panel, the setup guide,
// messages, what the AI is told the app is called) and the repository links. What it leaves alone, on purpose: paths and
// file names (~/Roamies/Data, roamies.exe, Roamies.app), the wake word ("Hey Roamies"; the panel can set another name),
// fonts, code comments, and the credit to Ken Kai. The installer, shortcuts, window icon name and the app identifier come
// from showcase/tauri/src-tauri/tauri.jason.conf.json, not from here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const NAME = 'Jason';
export const REPO = { from: 'KenKaiii/Roamies', to: 'bardiachatgpt-sudo/Masmasak' };

// Files with texts people read (relative to the showcase folder), and how many changes each must have at least: if upstream
// changes a file so that fewer match, `check` fails and the daily merge opens a pull request instead of releasing.
export const FILES = {
  'desktop.html': 1,
  'panel/index.html': 2,
  'panel/panel.js': 8,
  'onboarding/index.html': 2,
  'onboarding/onboarding.js': 4,
  'tauri/src-tauri/src/main.rs': 8,
  'tauri/src-tauri/src/sidecar.rs': 2,
  'tauri/src-tauri/src/voice.rs': 1,
  'tauri/src-tauri/hands-win/src/select.rs': 1,
  'tauri/src-tauri/hands-win/src/act.rs': 1,
  'tauri/sidecar/sidekick.mjs': 8,
  'tauri/sidecar/about.mjs': 1,
  'tauri/sidecar/lite.mjs': 1,
  'tauri/sidecar/agents.mjs': 1,
  'tauri/sidecar/tools.mjs': 3,
  'tauri/sidecar/diagnostics.mjs': 1,
  'tauri/sidecar/errors.mjs': 1,
  'tauri/sidecar/claudecode.mjs': 1,
  'tauri/sidecar/cardimage.mjs': 1,
  'tauri/sidecar/sync.mjs': 1,
};

const isComment = (line) => /^\s*(\/\/|\*|\/\*|<!--)/.test(line);

// Is the "Roamies" at this spot something to leave alone? `before` and `after` are the text around it on its line.
export function keep(before, after) {
  return /[\/\\._-]$/.test(before) // paths, file names: ~/Roamies, .Roamies
    || /^[\/\\_-]/.test(after) // Roamies/Data, Roamies-style
    || /^\.(app|exe)\b/.test(after) // Roamies.app, Roamies.exe
    || /\b(hey|hi|okay),? $/i.test(before) // the wake word
    || /(Creator of|built on) $/.test(before) // the credit to Ken Kai
    || /leave empty for $/.test(before) // the wake word's default
    || (before.endsWith("'") && after.startsWith("'")) // 'Roamies' as data: the wake word, a user agent, a folder
    || (before.endsWith('join("') && after.startsWith('")')) // the data folder
    || /^ (Arabic|Sync)\b/.test(after); // the font and the sync folder
}

/** One file's text, branded. Returns { text, count }. */
export function brandText(text) {
  let count = 0;
  const out = text.split('\n').map((line) => {
    if (isComment(line)) return line;
    let n = 0;
    let next = line.replace(/\bRoamies\b/g, (m, offset) => {
      if (keep(line.slice(0, offset), line.slice(offset + m.length))) return m;
      n++;
      return NAME;
    });
    // Jason is built on Roamies: where the AI is told who made the app, say so.
    next = next.replace(/(\bJason(?: \$\{[\w.]+\})?, an? (?:desktop )?app) by Ken Kai/g, '$1 built on Roamies by Ken Kai');
    // The links to the code go to this repository (the AGPL licence asks that the source of what is shipped be reachable).
    if (next.includes(REPO.from)) { next = next.split(REPO.from).join(REPO.to); n++; }
    count += n;
    return next;
  });
  return { text: out.join('\n'), count };
}

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Brands the files under `root` (the repository), or only counts when write is false. Returns the report. */
export function brand({ root = repoRoot, write = true } = {}) {
  const report = [];
  for (const [file, min] of Object.entries(FILES)) {
    const p = path.join(root, 'showcase', file);
    if (!fs.existsSync(p)) { report.push({ file, count: 0, min, problem: 'file is missing' }); continue; }
    const before = fs.readFileSync(p, 'utf8');
    const { text, count } = brandText(before);
    if (write && text !== before) fs.writeFileSync(p, text);
    report.push({ file, count, min, problem: count < min ? `${count} change(s), expected at least ${min}: upstream changed this file` : null });
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (!['apply', 'check'].includes(mode)) { console.error('Usage: node jason/brand.mjs apply|check'); process.exit(2); }
  const report = brand({ write: mode === 'apply' });
  for (const r of report) console.log(`${r.problem ? 'PROBLEM' : 'ok     '} ${String(r.count).padStart(3)}  ${r.file}${r.problem ? `: ${r.problem}` : ''}`);
  const bad = report.filter((r) => r.problem);
  console.log(mode === 'apply' ? `Branded ${report.reduce((n, r) => n + r.count, 0)} texts as ${NAME}.` : `${report.length - bad.length}/${report.length} files fit the branding rules.`);
  process.exit(bad.length ? 1 : 0);
}
