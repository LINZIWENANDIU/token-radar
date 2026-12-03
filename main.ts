// Token Launch Radar — the entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot (--input <file|dir>, default /input/snapshot.json), scores every
// pre-token protocol with the model in lib/model.ts, and writes the run's outputs:
//   board.json    the ranked board (100+ rows, the whole watchlist covered)
//   data.js       the dashboard's dataset, as window.RADAR
//   dashboard/    this repository's static page, copied across
//   screenshots/  this repository's three screenshots, copied across
//   dossier.json  buildDossier's summary of the dashboard and screenshots, written last
// The output directory is --output <dir>, else $MAKEFUN_OUTPUT_DIR, else /output.
// The run is deterministic: the same snapshot writes the same bytes, every time.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const root = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function flagValue(name: string, fallback: string): string {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < args.length) return args[at + 1]!;
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(message: string, code: number): never {
  process.stderr.write(`token-radar: ${message}\n`);
  process.exit(code);
}

const inputArg = flagValue('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile} — pass --input <snapshot.json|directory>`, 2);
const outDir = flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) fail(`the model produced a board the gate refuses: ${issue}`, 1);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board }, null, 1)}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

/** Copy a directory's regular files (dotfiles skipped) into the output, returning the names copied. */
function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    names.push(name);
  }
  return names;
}

const pageFiles = copyDir(join(root, 'dashboard'), join(outDir, 'dashboard'));
if (!pageFiles.includes('index.html')) fail('dashboard/ holds no index.html', 1);
if (pageFiles.length > DASHBOARD_CAPS.max_files) {
  fail(`dashboard/ holds ${pageFiles.length} files — the cap is ${DASHBOARD_CAPS.max_files}`, 1);
}
let pageBytes = 0;
for (const name of pageFiles) pageBytes += statSync(join(root, 'dashboard', name)).size;
if (pageBytes > DASHBOARD_CAPS.max_bytes) {
  fail(`dashboard/ totals ${pageBytes} bytes — the cap is ${DASHBOARD_CAPS.max_bytes}`, 1);
}

const shots = copyDir(join(root, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3 || shots.length > SCREENSHOT_CAPS.max) {
  fail(`screenshots/ holds ${shots.length} images — the entry hands in 3 or 4: the board, a detail view and a filtered view`, 1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) fail(`screenshots/${name}: names are letters, digits and . _ -, 1 to 128 characters`, 1);
  const bytes = statSync(join(root, 'screenshots', name)).size;
  if (bytes > SCREENSHOT_CAPS.max_bytes) {
    fail(`screenshots/${name} is ${bytes} bytes — the cap is ${SCREENSHOT_CAPS.max_bytes} per image`, 1);
  }
}

// The dossier goes last: the scorer rebuilds it from this same output and compares bytes.
const dossier = buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS });
writeFileSync(join(outDir, 'dossier.json'), dossier);

process.stdout.write(
  `token-radar: scanned ${snapshot.protocols.length} protocols, watchlist ${snapshot.watchlist.length}, board ${board.length} rows (${radar.early_size} early finds below the floor)\n` +
    `token-radar: wrote board.json, data.js, dashboard/ (${pageFiles.length} files), screenshots/ (${shots.length} images) and dossier.json (${dossier.length} bytes) to ${outDir}\n`,
);
