'use client';

import { useFrame, useThree } from '@react-three/fiber';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { COLS, DOOR, TILE_METRES } from '../../lib/casinoFloor';
import type { GraphicsQuality } from '../../lib/graphicsQuality';
import { lightSurfaces, reflectionStrength, releaseSurfaces, takeReflectiveSurfaces, type ReflectingSurface, type Room } from '../../lib/reflections';
import { LOBBY_NORTH_Z, LOBBY_SOUTH_Z, type LobbyState } from './Lobby';

// SRS-107.14: metal and glass on the casino floor and in the lobby reflect
// the room they're in. Once the scene is drawing, it takes a 360-degree
// picture of the casino floor (and, the first time the lobby is shown and
// lit, of the lobby) from the middle of each room, and gives it to every
// metal and clear glass surface (isReflective() in lib/reflections.ts), which
// reflect it sharply or blurred by how rough they are. Each room is captured
// once, so it costs a moment then and nothing after.
//
// None of this rebuilds a shader (the Windows freeze compile.ts avoids):
// before the first frame, those surfaces get a black stand-in picture of the
// same size, so their shaders are compiled with one; after that only the
// picture and envMapIntensity (a uniform) change, which is also how the
// graphics quality (SRS-107.13) turns them down.

/** The graphics quality the scene is drawing at (SRS-107.13), for the effects that follow it. */
export const QualityContext = createContext<GraphicsQuality>('high');

/** Each picture's size (per cube face). Every one is the same size, so swapping them needs no new shader. */
export const REFLECTION_SIZE = 256;

const doorX = (DOOR.x + DOOR.w / 2 - COLS / 2) * TILE_METRES;
/** Where each room's picture is taken from: its middle, above head height. */
export const CAPTURE_AT: Record<Room, THREE.Vector3> = {
  floor: new THREE.Vector3(doorX, 2.4, -1.2),
  lobby: new THREE.Vector3(doorX, 2.6, (LOBBY_NORTH_Z + LOBBY_SOUTH_Z) / 2),
};

/** Which room the camera is in, by how far forward it is: past the casino's front wall is the lobby. */
export function roomAt(cameraZ: number): Room {
  return cameraZ > LOBBY_NORTH_Z + 0.2 ? 'lobby' : 'floor';
}

export default function RoomReflections({ lobby }: { lobby: MutableRefObject<LobbyState> }) {
  const { gl, scene } = useThree();
  const quality = useContext(QualityContext);
  const pmrem = useMemo(() => new THREE.PMREMGenerator(gl), [gl]);
  // Black, so nothing shows before the first picture; the same size as them.
  const standIn = useMemo(() => pmrem.fromScene(new THREE.Scene(), 0, 0.1, 100, { size: REFLECTION_SIZE }), [pmrem]);
  const pictures = useRef<Partial<Record<Room, THREE.WebGLRenderTarget>>>({});
  const surfaces = useRef<ReflectingSurface[]>([]);

  // Before the first frame, so Warmup's compile builds the reflecting surfaces' shaders with a picture.
  useLayoutEffect(() => {
    const found = takeReflectiveSurfaces(scene, standIn.texture);
    surfaces.current = found;
    return () => releaseSurfaces(found);
  }, [scene, standIn]);

  useEffect(() => {
    const taken = pictures.current;
    return () => {
      for (const picture of Object.values(taken)) picture?.dispose();
      standIn.dispose();
      pmrem.dispose();
    };
  }, [pmrem, standIn]);

  /** Takes `room`'s 360-degree picture from its middle. */
  function capture(room: Room) {
    // 8 bits a channel: the neon's glow (far brighter than white) is clipped to white, so it doesn't wash the reflections out.
    const cube = new THREE.WebGLCubeRenderTarget(REFLECTION_SIZE, { type: THREE.UnsignedByteType });
    const camera = new THREE.CubeCamera(0.1, 60, cube);
    camera.position.copy(CAPTURE_AT[room]);
    camera.update(gl, scene);
    pictures.current[room] = pmrem.fromCubemap(cube.texture);
    cube.dispose();
  }

  useFrame(({ camera }) => {
    const room = roomAt(camera.position.z);
    // The floor straight away; the lobby once it's shown with its lights fully up.
    if (!pictures.current.floor) capture('floor');
    if (!pictures.current.lobby && lobby.current.shown && lobby.current.lit > 0.98) capture('lobby');
    const picture = pictures.current[room] ?? pictures.current.floor;
    lightSurfaces(surfaces.current, picture?.texture ?? null, reflectionStrength(quality, room));
  });

  return null;
}
