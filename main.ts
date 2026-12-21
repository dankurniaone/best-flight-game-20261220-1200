// Ember Canyon Post — entry program (Node 22, standard library only).
//
// The game itself is the static site in game/: open game/index.html in a
// desktop browser, or run `node serve.ts` and visit http://localhost:8080.
// It makes no network requests and loads no libraries; the canyon, the plane
// and the sound are all computed in the page.
//
// This program hands the entry in. It copies game/ and screenshots/ next to
// this file into the output directory and writes dossier.json there with the
// vendored make.fun library, which summarises the source for the judge. The
// four screenshots are staged in game/src/main.js (?shot=cover, cockpit,
// mail, landing): the opening seconds at golden hour with festival
// balloons flanking the ring and a live combo, the lit cockpit, a parcel
// under its parachute over the town, and the night final approach past
// lantern balloons to the mesa strip.
// Locally, MAKEFUN_OUTPUT_DIR stands in for the grader's /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// Caps the scorer enforces: at most 4 screenshots of 256 KiB, a bounded game
// tree, and a dossier text budget. Passing them here means a local run fails
// the same way the grader would, while there is still time to fix it.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log(`dossier.json written to ${out}`);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: entry refused: ${err.message}`);
    console.error('Check screenshots/ (3-4 JPEGs, each under 256 KiB) and game/ (index.html at its root).');
    process.exitCode = 1;
  } else {
    throw err;
  }
}
