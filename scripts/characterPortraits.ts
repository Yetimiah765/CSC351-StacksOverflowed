// Renders a head-and-shoulders portrait of every installed casino character,
// standing in the casino floor's idle pose
// (lib/characters.ts) for the profile's "Casino character" picker:
// public/models/characters/portraits/<id>.webp, 192 px square with a
// transparent background.
//
//   npm run characters:portraits
//
// Run it after npm run characters:add. It needs Google Chrome (headless, with
// its software WebGL), serves the models and three.js from node_modules on a
// local port, draws each model on a page with the same lighting, and saves
// what the page posts back. Commit the .webp files.

import { spawn } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { createServer } from 'http';
import { tmpdir } from 'os';
import { extname, join } from 'path';
import { buildSync } from 'esbuild';
import sharp from 'sharp';
import { CHARACTERS, INSTALLED_CHARACTERS_URL, isInstalled } from '../lib/characters';

const root = process.cwd();
const outDir = join(root, 'public', 'models', 'characters', 'portraits');
const SIZE = 192;
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((path) => existsSync(path));

// The page: loads one model, scales it to 1.7 m like the casino floor does,
// frames the head and shoulders (from the Head bone, so tall hair doesn't
// throw it off), turns it a little to the side, and posts the picture back.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script></head><body>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { retargetClip } from '/retarget.js';
const q = new URLSearchParams(location.search);
const N = 512;
const r = new THREE.WebGLRenderer({ antialias: true, alpha: !q.get('opaque'), preserveDrawingBuffer: true });
r.setSize(N, N); r.setClearColor(0x334455, q.get('opaque') ? 1 : 0); r.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(r.domElement);
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xfff4e6, 0x334155, 2.0));
const key = new THREE.DirectionalLight(0xffffff, 2.6); key.position.set(1.5, 2.5, 3); scene.add(key);
const rim = new THREE.DirectionalLight(0x93c5fd, 1.4); rim.position.set(-2, 1.5, -2); scene.add(rim);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const load = (url) => new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));
try {
  const [moves, g] = await Promise.all([load('/models/moves.glb'), load(q.get('m'))]);
  const body = g.scene;
  body.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  body.updateMatrixWorld(true);
  // Measured standing straight (the bind pose), as the casino floor sizes them.
  const height = new THREE.Box3().setFromObject(body).getSize(new THREE.Vector3()).y;
  // Then posed with the floor's own idle clip (retarget.ts), arms down.
  const find = (clips, name) => clips.find((clip) => clip.name === name);
  const idle = retargetClip(
    { root: moves.scene, reference: find(moves.animations, 'TPose') },
    { root: body, reference: find(g.animations, 'TPose') },
    find(moves.animations, 'Idle')
  );
  const mixer = new THREE.AnimationMixer(body);
  mixer.clipAction(idle).play();
  mixer.setTime(1.2);
  body.scale.setScalar(1.7 / height);
  body.rotation.y = 0.35;
  scene.add(body);
  body.updateMatrixWorld(true);
  // The top 55 cm of the model (head and shoulders), a little room above the hair.
  let head = null;
  body.traverse((o) => { if (!head && /Head$/.test(o.name)) head = o; });
  const x = head ? head.getWorldPosition(new THREE.Vector3()).x : 0;
  // Measured vertex by vertex in the pose (a skinned mesh's cached bounds are its T-pose).
  body.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.update(); });
  const top = new THREE.Box3().setFromObject(body, true).max.y + 0.04;
  const span = 0.55;
  const fov = 24;
  const focus = new THREE.Vector3(x, top - span / 2, 0);
  const cam = new THREE.PerspectiveCamera(fov, 1, 0.05, 20);
  cam.position.set(focus.x, focus.y, span / 2 / Math.tan(THREE.MathUtils.degToRad(fov / 2)) + 0.15);
  cam.lookAt(focus);
  r.render(scene, cam);
  await fetch('/log', { method: 'POST', body: JSON.stringify({ height, head: head && head.name, top }) });
  await fetch('/save', { method: 'POST', body: r.domElement.toDataURL('image/png') });
} catch (e) {
  await fetch('/save', { method: 'POST', body: 'error:' + e });
}
</script></body></html>`;

const TYPES: Record<string, string> = { '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.html': 'text/html' };

async function main() {
  if (!CHROME) throw new Error('Google Chrome is needed to render the portraits.');
  const installed: string[] = JSON.parse(readFileSync(join(root, 'public', INSTALLED_CHARACTERS_URL), 'utf8'));
  const characters = CHARACTERS.filter((c) => isInstalled(c.id, installed));
  mkdirSync(outDir, { recursive: true });
  // The casino floor's retarget.ts, for the page (three stays external, from node_modules).
  const retargetJs = buildSync({
    entryPoints: [join(root, 'components', 'casinoFloor', 'retarget.ts')],
    bundle: true,
    format: 'esm',
    external: ['three'],
    write: false,
  }).outputFiles[0].text;

  let waiting: ((body: string) => void) | null = null;
  const server = createServer(async (req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (req.method === 'POST' && url === '/log') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      if (process.env.PORTRAIT_DEBUG) console.log(Buffer.concat(chunks).toString());
      res.end('ok');
      return;
    }
    if (req.method === 'POST' && url === '/save') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      res.end('ok');
      waiting?.(Buffer.concat(chunks).toString());
      return;
    }
    if (url === '/retarget.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(retargetJs);
      return;
    }
    const file = url === '/' ? null : url.startsWith('/three/') ? join(root, 'node_modules', url) : join(root, 'public', url);
    if (!file) {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(PAGE);
      return;
    }
    try {
      const body = readFileSync(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;

  const profile = mkdtempSync(join(tmpdir(), 'portrait-'));
  for (const character of characters) {
    const posted = new Promise<string>((resolve, reject) => {
      waiting = resolve;
      setTimeout(() => reject(new Error(`${character.name}: no picture after 2 minutes`)), 120_000);
    });
    const chrome = spawn(
      CHROME,
      ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', `--user-data-dir=${profile}`, '--window-size=512,512', `http://localhost:${port}/?m=${encodeURIComponent(character.modelUrl)}${process.env.PORTRAIT_OPAQUE ? '&opaque=1' : ''}`],
      { stdio: 'ignore' }
    );
    try {
      const body = await posted;
      if (body.startsWith('error:')) throw new Error(`${character.name}: ${body.slice(6)}`);
      const png = Buffer.from(body.split(',')[1], 'base64');
      if (process.env.PORTRAIT_DEBUG) writeFileSync(join(outDir, `${character.id}.debug.png`), png);
      await sharp(png).resize(SIZE, SIZE).webp({ quality: 88, alphaQuality: 100 }).toFile(join(outDir, `${character.id}.webp`));
      console.log(`${character.name}: portraits/${character.id}.webp`);
    } finally {
      chrome.kill();
    }
  }
  server.close();
  // Chrome can hold its profile for a moment after it's closed; it's only a temp folder.
  setTimeout(() => {
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  }, 2000);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
