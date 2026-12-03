// Adds Mixamo characters to the casino floor (lib/characters.ts).
//
// 1. Sign in at https://www.mixamo.com, open Characters, and for each one in
//    lib/characters.ts click it, then Download: Format "FBX Binary (.fbx)",
//    Pose "T-pose". Save it in characters-fbx/ at the project root, named
//    after the character, e.g. characters-fbx/Remy.fbx (case doesn't matter).
// 2. Install the two converters for this run only (not saved to package.json,
//    since they bundle large binaries nobody else needs):
//      npm install --no-save fbx2gltf @gltf-transform/cli
// 3. npm run characters:add
//
// Each FBX becomes public/models/characters/<id>.glb: converted to glTF
// binary, its textures resized to at most 1024 px, and its meshes
// meshopt-compressed like the other models in public/models/ (drei's
// useGLTF decodes them). Then public/models/characters/installed.json is
// rewritten to list every character whose .glb is there, which is how the
// profile's picker and the floor know which ones can be used. Commit the
// .glb files and installed.json; characters-fbx/ is ignored by git.

import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { join, parse } from 'path';
import { CHARACTERS, DEFAULT_CHARACTER_ID } from '../lib/characters';

const root = process.cwd();
const inputDir = join(root, 'characters-fbx');
const outputDir = join(root, 'public', 'models', 'characters');
const workDir = join(root, 'characters-fbx', '.work');
const require = createRequire(join(root, 'package.json'));

function tool<T>(name: string): T {
  try {
    return require(name) as T;
  } catch {
    console.error(`${name} isn't installed. Run:\n  npm install --no-save fbx2gltf @gltf-transform/cli`);
    process.exit(1);
  }
}

async function main() {
  mkdirSync(outputDir, { recursive: true });
  const added: string[] = [];

  if (existsSync(inputDir)) {
    const fbxFiles = readdirSync(inputDir).filter((file) => file.toLowerCase().endsWith('.fbx'));
    if (fbxFiles.length) {
      const convert = tool<(src: string, dest: string, opts?: string[]) => Promise<string>>('fbx2gltf');
      tool('@gltf-transform/cli/package.json');
      const cli = join(require.resolve('@gltf-transform/cli/package.json'), '..', 'bin', 'cli.js');
      mkdirSync(workDir, { recursive: true });

      for (const file of fbxFiles) {
        const name = parse(file).name.toLowerCase().replace(/[^a-z]/g, '');
        const character = CHARACTERS.find((c) => c.id === name || c.name.toLowerCase().replace(/[^a-z]/g, '') === name);
        if (!character) {
          console.warn(`Skipping ${file}: no character called that in lib/characters.ts.`);
          continue;
        }
        if (character.id === DEFAULT_CHARACTER_ID) {
          console.warn(`Skipping ${file}: Michelle already ships as public/models/player.glb.`);
          continue;
        }
        const raw = join(workDir, `${character.id}.glb`);
        const resized = join(workDir, `${character.id}.resized.glb`);
        const out = join(outputDir, `${character.id}.glb`);
        console.log(`${character.name}: converting ${file}…`);
        await convert(join(inputDir, file), raw);
        execFileSync(process.execPath, [cli, 'resize', raw, resized, '--width', '1024', '--height', '1024'], { stdio: 'inherit' });
        execFileSync(process.execPath, [cli, 'meshopt', resized, out], { stdio: 'inherit' });
        added.push(character.name);
      }
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  // Every character whose model is in place, in the list's order.
  const installed = CHARACTERS.filter((c) => c.id !== DEFAULT_CHARACTER_ID && existsSync(join(outputDir, `${c.id}.glb`))).map((c) => c.id);
  writeFileSync(join(outputDir, 'installed.json'), `${JSON.stringify(installed, null, 2)}\n`);

  if (added.length) console.log(`Added ${added.join(', ')}.`);
  console.log(`Installed characters: ${installed.length ? installed.join(', ') : 'none yet'} (plus Michelle).`);
  const missing = CHARACTERS.filter((c) => c.id !== DEFAULT_CHARACTER_ID && !installed.includes(c.id)).map((c) => c.name);
  if (missing.length) console.log(`Still to download from Mixamo: ${missing.join(', ')}.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
