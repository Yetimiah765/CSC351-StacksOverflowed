import { readFileSync } from 'fs';
import { join } from 'path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  isReflective,
  lightSurfaces,
  reflectionStrength,
  releaseSurfaces,
  takeReflectiveSurfaces,
} from '../../lib/reflections';

// SRS-107.14: metal and glass on the casino floor and in the lobby reflect
// the room they're in. Only those surfaces get the room's picture (all of
// them cost the lobby a fifth of its frame rate and washed it grey), big flat
// floors opt out (from one spot a picture knows only directions), and the
// graphics quality (SRS-107.13) turns it down without rebuilding a shader.

const READ = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const brass = () => new THREE.MeshStandardMaterial({ color: '#b08d57', metalness: 1, roughness: 0.3 });
const felt = () => new THREE.MeshStandardMaterial({ color: '#0f5132', metalness: 0, roughness: 0.9 });
const glass = () => new THREE.MeshPhysicalMaterial({ color: '#e8f3ff', roughness: 0.05, transparent: true, opacity: 0.3 });

describe('Room reflections (SRS-107.14)', () => {
  it('are given to metal and clear glass, and nothing else', () => {
    expect(isReflective(brass())).toBe(true);
    expect(isReflective(new THREE.MeshStandardMaterial({ metalness: 0.8, roughness: 0.25 }))).toBe(true); // gold trim
    expect(isReflective(glass())).toBe(true);
    expect(isReflective(felt())).toBe(false);
    // Frosted, or glossy but not see-through (a lacquered rail), or a little metallic like the floor's base.
    expect(isReflective(new THREE.MeshStandardMaterial({ roughness: 0.5, transparent: true, opacity: 0.5 }))).toBe(false);
    expect(isReflective(new THREE.MeshPhysicalMaterial({ roughness: 0.1, clearcoat: 1 }))).toBe(false);
    expect(isReflective(new THREE.MeshPhysicalMaterial({ metalness: 0.3, roughness: 0.5, clearcoat: 1 }))).toBe(false);
  });

  it('leave out a surface that opts out, even metal', () => {
    expect(isReflective(new THREE.MeshStandardMaterial({ metalness: 1, envMapIntensity: 0 }))).toBe(false);
  });

  it('give each reflecting material a black stand-in, turned off, before anything is drawn, so its shader is built with a picture from the start', () => {
    const scene = new THREE.Scene();
    const shared = brass();
    const glassPane = glass();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), shared));
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), shared)); // the same brass twice
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), felt()));
    const group = new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry(), [felt(), glassPane])); // nested, with several materials
    scene.add(group);
    const ownPicture = new THREE.Texture();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ metalness: 1, envMap: ownPicture })));
    const standIn = new THREE.Texture();

    const found = takeReflectiveSurfaces(scene, standIn);

    expect(found.map((surface) => surface.material)).toEqual([shared, glassPane]);
    for (const { material } of found) {
      expect(material.envMap).toBe(standIn);
      expect(material.envMapIntensity).toBe(0);
    }
  });

  it("show the room's picture once it's taken, at each surface's own strength, and put everything back when the floor closes", () => {
    const scene = new THREE.Scene();
    const strong = brass();
    const soft = new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.4, envMapIntensity: 0.5 });
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), strong), new THREE.Mesh(new THREE.BoxGeometry(), soft));
    const found = takeReflectiveSurfaces(scene, new THREE.Texture());

    lightSurfaces(found, null, 1);
    expect([strong.envMapIntensity, soft.envMapIntensity]).toEqual([0, 0]);

    const picture = new THREE.Texture();
    lightSurfaces(found, picture, 1);
    expect([strong.envMap, soft.envMap]).toEqual([picture, picture]);
    expect([strong.envMapIntensity, soft.envMapIntensity]).toEqual([1, 0.5]);

    releaseSurfaces(found);
    expect([strong.envMap, soft.envMap]).toEqual([null, null]);
    expect([strong.envMapIntensity, soft.envMapIntensity]).toEqual([1, 0.5]);
  });

  it('turn off at the low graphics quality by strength alone, which rebuilds no shader', () => {
    expect(reflectionStrength('high', 'floor')).toBeGreaterThan(0);
    expect(reflectionStrength('high', 'lobby')).toBeGreaterThan(0);
    expect(reflectionStrength('low', 'floor')).toBe(0);
    expect(reflectionStrength('low', 'lobby')).toBe(0);
    const scene = new THREE.Scene();
    const material = brass();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), material));
    const found = takeReflectiveSurfaces(scene, new THREE.Texture());
    const picture = new THREE.Texture();
    lightSurfaces(found, picture, reflectionStrength('low', 'floor'));
    expect(material.envMap).toBe(picture);
    expect(material.envMapIntensity).toBe(0);
  });

  it("leave the casino floor and the lobby's big flat floors out, so nothing shows up in the wrong place on them", () => {
    expect(READ('components/casinoFloor/Scene.tsx')).toMatch(/<meshPhysicalMaterial color="#0b0f19"[^>]*envMapIntensity=\{0\}/);
    expect(READ('components/casinoFloor/Lobby.tsx')).toMatch(/<meshPhysicalMaterial map=\{marble\} bumpMap=\{marble\}[^>]*envMapIntensity=\{0\}/);
  });

  it('are taken once per room by the scene, with the stand-in in place before the first frame', () => {
    const component = READ('components/casinoFloor/RoomReflections.tsx');
    expect(component).toContain('useLayoutEffect(() => {\n    const found = takeReflectiveSurfaces(scene, standIn.texture);');
    expect(component).toContain("if (!pictures.current.floor) capture('floor');");
    expect(component).toContain("if (!pictures.current.lobby && lobby.current.shown && lobby.current.lit > 0.98) capture('lobby');");
    expect(component).toContain('lightSurfaces(surfaces.current, picture?.texture ?? null, reflectionStrength(quality, room));');
    const scene = READ('components/casinoFloor/Scene.tsx');
    expect(scene).toContain('<RoomReflections lobby={lobby} />');
    expect(scene).toContain('<QualityContext.Provider value={quality}>');
  });
});
