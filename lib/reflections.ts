// Which surfaces reflect the room they're in (SRS-107.14), and how strongly.
// Pure, so it's unit-tested in __tests__/lib/reflections.test.ts;
// components/casinoFloor/RoomReflections.tsx applies it.
//
// Only metal (brass, gold trim, chrome) and clear glass get the room's
// picture. Giving it to every material made the whole scene sample it, which
// cost the lobby about a fifth of its frame rate, and washed matt walls,
// carpets and floors with a grey haze they don't need. Big flat floors are
// left out on purpose too: a picture taken from one spot knows only
// directions, so on a flat mirror things show up in the wrong place.

import type * as THREE from 'three';
import type { GraphicsQuality } from './graphicsQuality';

/** The parts of a material that decide whether it reflects the room. */
export interface SurfaceLike {
  metalness: number;
  roughness: number;
  transparent: boolean;
  opacity: number;
  envMapIntensity: number;
}

/** Metal at least this metallic reflects the room. */
export const METAL_FROM = 0.5;
/** Glass (see-through) at most this rough reflects the room. */
export const GLASS_ROUGHNESS_TO = 0.2;

/** Whether a surface should reflect the room: metal, or clear glass, and not opted out (envMapIntensity 0). */
export function isReflective(surface: SurfaceLike): boolean {
  if (surface.envMapIntensity <= 0) return false;
  if (surface.metalness >= METAL_FROM) return true;
  return surface.transparent && surface.opacity < 1 && surface.roughness <= GLASS_ROUGHNESS_TO;
}

export type Room = 'floor' | 'lobby';

/** How strongly each room's reflections show at high quality; at low quality, 0. */
export const REFLECTION_STRENGTH: Record<Room, number> = { floor: 1, lobby: 1 };

/** How strongly the reflections show at `quality` in `room`. */
export function reflectionStrength(quality: GraphicsQuality, room: Room): number {
  return quality === 'high' ? REFLECTION_STRENGTH[room] : 0;
}

/** A surface that reflects the room, with how strongly it does at full strength (its own envMapIntensity). */
export interface ReflectingSurface {
  material: THREE.MeshStandardMaterial;
  strength: number;
}

/**
 * Finds every metal and clear glass surface in `scene` (each material once)
 * and gives it the black `standIn` picture, turned off, so its shader is
 * compiled with a picture from the start. Surfaces that already have their
 * own picture are left alone.
 */
export function takeReflectiveSurfaces(scene: THREE.Object3D, standIn: THREE.Texture): ReflectingSurface[] {
  const found: ReflectingSurface[] = [];
  const seen = new Set<THREE.Material>();
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const standard = material as THREE.MeshStandardMaterial;
      if (!material || seen.has(material) || !standard.isMeshStandardMaterial || standard.envMap || !isReflective(standard)) continue;
      seen.add(material);
      found.push({ material: standard, strength: standard.envMapIntensity });
      standard.envMap = standIn;
      standard.envMapIntensity = 0;
      standard.needsUpdate = true;
    }
  });
  return found;
}

/** Shows `picture` (or nothing, while there's none) on every surface found, `strength` times its own strength. */
export function lightSurfaces(surfaces: ReflectingSurface[], picture: THREE.Texture | null, strength: number) {
  for (const surface of surfaces) {
    if (picture && surface.material.envMap !== picture) surface.material.envMap = picture;
    surface.material.envMapIntensity = picture ? surface.strength * strength : 0;
  }
}

/** Puts every surface found back as it was. */
export function releaseSurfaces(surfaces: ReflectingSurface[]) {
  for (const { material, strength } of surfaces) {
    material.envMap = null;
    material.envMapIntensity = strength;
    material.needsUpdate = true;
  }
}
