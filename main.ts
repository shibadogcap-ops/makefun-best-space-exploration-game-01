// STARLIGHT DRIFT — entry script.
// Copies the playable game (game/) and screenshots/ beside this script into the
// output directory, then writes dossier.json describing them for the make.fun
// scorer. Everything is anchored to this file's own location so it works no
// matter which directory the grader runs it from.
//
// Node 22 stdlib only. No network, no build step.

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

function fail(message: string): never {
  console.error(`main.ts: ${message}`);
  process.exit(1);
}

const GAME_SRC = join(HERE, 'game');
const SHOTS_SRC = join(HERE, 'screenshots');

if (!existsSync(GAME_SRC)) fail(`no game/ directory next to ${import.meta.url}`);

const OUT = process.env.MAKEFUN_OUTPUT_DIR?.trim() || '/output';
mkdirSync(OUT, { recursive: true });

// Empty the output directory's contents, never the directory itself: /output is
// bind-mounted by the grader and removing it would fail with EPERM.
for (const entry of readdirSync(OUT)) {
  rmSync(join(OUT, entry), { recursive: true, force: true });
}

// game/ is required; screenshots/ is optional here because an early scaffold may
// not have renders yet — buildDossier will refuse without them.
cpSync(GAME_SRC, join(OUT, 'game'), { recursive: true });
if (existsSync(SHOTS_SRC)) {
  cpSync(SHOTS_SRC, join(OUT, 'screenshots'), { recursive: true });
}

try {
  const dossier = buildDossier(OUT, {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
    game_path_max_bytes: 1000,
  });
  writeFileSync(join(OUT, 'dossier.json'), dossier);
} catch (err) {
  if (err instanceof DossierError) {
    fail(`refusing to write dossier.json: ${err.message}`);
  }
  throw err;
}

console.log(`main.ts: wrote ${OUT}/dossier.json`);
