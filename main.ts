import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUTPUT = '/output';

const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);

async function assertEntrySources(): Promise<void> {
  const gamePage = join(HERE, 'game', 'index.html');
  const screenshotsDir = join(HERE, 'screenshots');
  try {
    const pageStat = await stat(gamePage);
    if (!pageStat.isFile() || pageStat.size === 0) {
      throw new Error(`missing or empty game page: ${gamePage}`);
    }
  } catch (error) {
    throw new Error(`cannot find game/index.html: ${(error as Error).message}`);
  }
  let entries;
  try {
    entries = await readdir(screenshotsDir);
  } catch (error) {
    throw new Error(`cannot read screenshots/: ${(error as Error).message}`);
  }
  const images = entries.filter((entry) => {
    const dot = entry.lastIndexOf('.');
    const extension = dot === -1 ? '' : `.${entry.slice(dot + 1).toLowerCase()}`;
    return IMAGE_EXTENSIONS.has(extension);
  });
  if (images.length === 0) throw new Error('screenshots/ holds no PNG or JPEG render');
}

async function clearContents(dir: string): Promise<void> {
  const entries = await readdir(dir);
  await Promise.all(entries.map((entry) => rm(join(dir, entry), { recursive: true, force: true })));
}

async function copyTree(from: string, to: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(from);
  } catch (error) {
    throw new Error(`missing required entry directory ${from}: ${(error as Error).message}`);
  }
  await mkdir(to, { recursive: true });
  for (const entry of entries) {
    await cp(join(from, entry), join(to, entry), { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  await assertEntrySources();
  await mkdir(OUTPUT, { recursive: true });
  await clearContents(OUTPUT);
  await copyTree(join(HERE, 'game'), join(OUTPUT, 'game'));
  await copyTree(join(HERE, 'screenshots'), join(OUTPUT, 'screenshots'));

  const first = buildDossier(OUTPUT, CAPS);
  const second = buildDossier(OUTPUT, CAPS);
  if (!Buffer.from(first).equals(Buffer.from(second))) {
    throw new Error('buildDossier was not byte-deterministic across two builds; refusing to write /output/dossier.json');
  }
  await writeFile(join(OUTPUT, 'dossier.json'), first);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});