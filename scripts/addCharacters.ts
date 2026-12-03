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
// 4. npm run characters:portraits (their pictures for the profile's picker)
//
// Each FBX becomes public/models/characters/<id>.glb: converted to glTF
// binary, its textures resized to at most 1024 px and turned into WebP, its
// materials made solid (see fixMaterials), and its meshes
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

/**
 * fbx2gltf misreads Mixamo's opacity: it gives most hair a fully transparent
 * blended material (so the hair vanishes) and some bodies a blended one (so
 * they're drawn see-through, out of order with their clothes). Everything is
 * made solid; hair, eyelashes and brows keep their texture's cut-out edges
 * (alpha mask) and are drawn from both sides, as hair cards need.
 */
/** The parts of a gltf-transform Material that fixMaterials uses. */
interface GltfMaterial {
  getName(): string;
  getBaseColorFactor(): number[];
  setBaseColorFactor(factor: number[]): GltfMaterial;
  setAlphaMode(mode: 'OPAQUE' | 'MASK' | 'BLEND'): GltfMaterial;
  setAlphaCutoff(cutoff: number): GltfMaterial;
  setDoubleSided(doubleSided: boolean): GltfMaterial;
}

async function fixMaterials(input: string, output: string) {
  // Installed only for this run (npm install --no-save), so imported by a
  // name TypeScript doesn't check: they aren't there when the app is built.
  const core = '@gltf-transform/core';
  const extensions = '@gltf-transform/extensions';
  const { NodeIO } = await import(core);
  const { ALL_EXTENSIONS } = await import(extensions);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const document = await io.read(input);
  for (const material of document.getRoot().listMaterials() as GltfMaterial[]) {
    const [r, g, b] = material.getBaseColorFactor();
    material.setBaseColorFactor([r, g, b, 1]);
    if (/hair|lash|brow/i.test(material.getName())) {
      material.setAlphaMode('MASK').setAlphaCutoff(0.5).setDoubleSided(true);
    } else {
      material.setAlphaMode('OPAQUE');
    }
  }
  await io.write(output, document);
}

async function main() {
  mkdirSync(outputDir, { recursive: true });
  const added: string[] = [];

  if (existsSync(inputDir)) {
    const fbxFiles = readdirSync(inputDir).filter((file) => file.toLowerCase().endsWith('.fbx'));
    if (fbxFiles.length) {
      const convert = tool<(src: string, dest: string, opts?: string[]) => Promise<string>>('fbx2gltf');
      // Run by its file, since the package doesn't export anything require() can load.
      const cli = join(root, 'node_modules', '@gltf-transform', 'cli', 'bin', 'cli.js');
      if (!existsSync(cli)) {
        console.error(`@gltf-transform/cli isn't installed. Run:\n  npm install --no-save fbx2gltf @gltf-transform/cli`);
        process.exit(1);
      }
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
        const webp = join(workDir, `${character.id}.webp.glb`);
        const out = join(outputDir, `${character.id}.glb`);
        console.log(`${character.name}: converting ${file}…`);
        await convert(join(inputDir, file), raw);
        const run = (...args: string[]) => execFileSync(process.execPath, [cli, ...args], { stdio: 'inherit' });
        run('resize', raw, resized, '--width', '1024', '--height', '1024');
        // WebP textures (three loads EXT_texture_webp) are a fraction of the PNGs' size.
        run('webp', resized, webp, '--quality', '85');
        const solid = join(workDir, `${character.id}.solid.glb`);
        await fixMaterials(webp, solid);
        run('meshopt', solid, out);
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
