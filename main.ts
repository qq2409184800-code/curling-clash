// Curling Clash entrypoint (Node 22, TypeScript run as-is).
// Copies the static game and screenshots into /output (or ./out when
// /output is not writable) and writes a dossier.json describing the entry.
import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

function pickOutput(): string {
  try {
    mkdirSync("/output", { recursive: true });
    return "/output";
  } catch {
    const local = join(root, "out");
    mkdirSync(local, { recursive: true });
    return local;
  }
}

function listFiles(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) out.push(...listFiles(full, rel));
    else out.push(rel);
  }
  return out;
}

const output = pickOutput();
for (const part of ["game", "screenshots"]) {
  const src = join(root, part);
  if (existsSync(src)) cpSync(src, join(output, part), { recursive: true });
}

const dossier = {
  title: "Curling Clash",
  slug: "best-curling-game-20261228-2125",
  description:
    "A physics curling web game: drag to aim with a curl preview, choose spin, sweep to reduce friction, elastic stone collisions, real house scoring, 3 ends against an AI opponent, mobile touch support.",
  entry: "game/index.html",
  screenshots: existsSync(join(root, "screenshots"))
    ? listFiles(join(root, "screenshots")).map((f) => `screenshots/${f}`)
    : [],
  files: listFiles(join(root, "game")).map((f) => `game/${f}`),
  how_to_play: [
    "Drag down on the ice to aim; the dashed line previews the curling path.",
    "Pick left spin, straight, or right spin before releasing; slower stones curl more.",
    "Hold the sweep button (or Space) while your stone slides to reduce friction.",
    "Only the team closest to the button scores; 3 ends, 4 stones each per end.",
  ],
};

writeFileSync(join(output, "dossier.json"), JSON.stringify(dossier, null, 2) + "\n");
console.log(`Curling Clash: wrote game, screenshots and dossier.json to ${output}`);
