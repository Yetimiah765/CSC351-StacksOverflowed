'use client';

import { useFrame } from '@react-three/fiber';
import { useContext, useMemo, useRef } from 'react';
import * as THREE from 'three';
import {
  BEAM_STRENGTH,
  BEAM_TOP_RADIUS,
  LAMP_HEIGHT,
  beamMotes,
  beamRadiusAt,
  dustTime,
  lightBeams,
  moteBrightness,
  motePosition,
  type Beam,
  type Mote,
} from '../../lib/lightBeams';
import { QualityContext } from './RoomReflections';
import { glowTexture } from './textures';

// SRS-107.17: each game's light on the casino floor shows as a soft beam of
// light through faintly hazy air, from its lamp down to the game, with specks
// of dust drifting slowly through it (lib/lightBeams.ts says where).
//
// The beam is an open cone, drawn additively, that fades out towards its
// edges (by how side-on the camera sees it there) and towards the floor, with
// faint streaks of haze slowly turning in it. The dust is one cloud of points
// for every beam, moved each frame. Neither rebuilds a shader: at the low
// graphics quality (SRS-107.13) both are only hidden, and they're shown from
// the start at high, so their shaders are compiled with the rest. The lamps
// themselves are always there. None of it can be clicked: it isn't in the
// floor's click group, and it isn't raycast.

const noRaycast = () => null;
/** A speck of dust's size (metres) and how much brighter than its beam it glints, so the brightest catch the bloom. */
const MOTE_SIZE = 0.055;
const MOTE_GLOW = 1.8;

const BEAM_VERTEX = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vToCamera;
  varying float vDown;
  varying float vAround;
  #include <fog_pars_vertex>
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vToCamera = cameraPosition - world.xyz;
    vDown = 1.0 - uv.y; // 0 at the lamp, 1 at the floor
    vAround = uv.x;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const BEAM_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uStrength;
  uniform float uTime;
  varying vec3 vNormalW;
  varying vec3 vToCamera;
  varying float vDown;
  varying float vAround;
  #include <fog_pars_fragment>
  void main() {
    // Soft at the edges: seen side-on there, so it fades out.
    float facing = abs(dot(normalize(vNormalW), normalize(vToCamera)));
    float edge = facing * facing;
    // Brightest at the lamp, fading towards the floor without quite going out (beamGlowAt()).
    // (Clamped: interpolation can take it a hair below 0, and pow() of a negative number is NaN, which the bloom would smear over the whole view.)
    float glow = 0.15 + 0.85 * pow(clamp(1.0 - vDown, 0.0, 1.0), 1.6);
    // Faint streaks of haze, slowly turning (six round the beam, so they meet at its seam).
    float haze = 0.82 + 0.18 * sin(vAround * 37.69911 + uTime * 0.3 + vDown * 5.0);
    float alpha = uStrength * edge * glow * haze;
    #ifdef USE_FOG
      alpha *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    gl_FragColor = vec4(uColor, clamp(alpha, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export default function LightBeams({ reducedMotion = false }: { reducedMotion?: boolean }) {
  const quality = useContext(QualityContext);
  const beams = useMemo(() => lightBeams(), []);
  return (
    <>
      {beams.map((beam) => (
        <Lamp key={beam.id} beam={beam} />
      ))}
      {/* At high quality only (SRS-107.13); hiding them changes no shader. */}
      <group visible={quality === 'high'}>
        <BeamCones beams={beams} reducedMotion={reducedMotion} />
        <Dust beams={beams} shown={quality === 'high'} reducedMotion={reducedMotion} />
      </group>
    </>
  );
}

/** The lamp hanging over a game: a dark can on a stem, its lens glowing. */
function Lamp({ beam }: { beam: Beam }) {
  const lens = useMemo(() => new THREE.Color(beam.color).multiplyScalar(3), [beam.color]);
  return (
    <group position={[beam.x, LAMP_HEIGHT, beam.z]}>
      {/* The stem, up into the dark. */}
      <mesh position={[0, 1.2, 0]} raycast={noRaycast}>
        <cylinderGeometry args={[0.018, 0.018, 2, 8]} />
        <meshStandardMaterial color="#1b1b1f" metalness={0.6} roughness={0.5} />
      </mesh>
      {/* The can, dark bronze. */}
      <mesh position={[0, 0.17, 0]} raycast={noRaycast}>
        <cylinderGeometry args={[0.12, BEAM_TOP_RADIUS + 0.04, 0.32, 24, 1, true]} />
        <meshStandardMaterial color="#2a2118" metalness={0.8} roughness={0.35} side={THREE.DoubleSide} />
      </mesh>
      {/* A gold rim round its mouth. */}
      <mesh position={[0, 0.012, 0]} rotation={[Math.PI / 2, 0, 0]} raycast={noRaycast}>
        <torusGeometry args={[BEAM_TOP_RADIUS + 0.04, 0.012, 8, 24]} />
        <meshStandardMaterial color="#b08d57" metalness={1} roughness={0.3} />
      </mesh>
      {/* The lens, bright enough to bloom. */}
      <mesh position={[0, 0.03, 0]} rotation={[Math.PI / 2, 0, 0]} raycast={noRaycast}>
        <circleGeometry args={[BEAM_TOP_RADIUS + 0.03, 24]} />
        <meshBasicMaterial color={lens} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

/** Every beam's cone of hazy light, sharing one clock for the haze. */
function BeamCones({ beams, reducedMotion }: { beams: Beam[]; reducedMotion: boolean }) {
  const time = useMemo(() => ({ value: 0 }), []);
  useFrame(({ clock }) => {
    time.value = dustTime(clock.elapsedTime, reducedMotion);
  });
  return (
    <>
      {beams.map((beam) => (
        <BeamCone key={beam.id} beam={beam} time={time} />
      ))}
    </>
  );
}

function BeamCone({ beam, time }: { beam: Beam; time: { value: number } }) {
  const uniforms = useMemo(
    () => ({
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uColor: { value: new THREE.Color(beam.color) },
      uStrength: { value: BEAM_STRENGTH },
      uTime: time,
    }),
    [beam.color, time]
  );
  return (
    <mesh position={[beam.x, LAMP_HEIGHT / 2, beam.z]} raycast={noRaycast} renderOrder={2}>
      <cylinderGeometry args={[BEAM_TOP_RADIUS, beamRadiusAt(0), LAMP_HEIGHT, 48, 1, true]} />
      <shaderMaterial
        vertexShader={BEAM_VERTEX}
        fragmentShader={BEAM_FRAGMENT}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        side={THREE.DoubleSide}
        fog
      />
    </mesh>
  );
}

/** The dust in every beam, at time `t`: each speck's place, and its colour (its beam's light, as bright as it shows). */
interface DustCloud {
  motes: { beam: Beam; mote: Mote; color: THREE.Color }[];
  positions: Float32Array;
  colors: Float32Array;
}

function fillDust({ motes, positions, colors }: DustCloud, t: number) {
  motes.forEach(({ beam, mote, color }, i) => {
    const at = motePosition(beam, mote, t);
    const bright = MOTE_GLOW * moteBrightness(mote, at.y, t);
    positions.set([at.x, at.y, at.z], i * 3);
    colors.set([color.r * bright, color.g * bright, color.b * bright], i * 3);
  });
}

/** The dust in every beam: one cloud of points, each tinted by its beam's light. */
function Dust({ beams, shown, reducedMotion }: { beams: Beam[]; shown: boolean; reducedMotion: boolean }) {
  const sprite = useMemo(() => glowTexture(), []);
  // Laid out at time 0 from the start, so the compile and a still view see it where it is.
  const cloud = useMemo(() => {
    const motes = beams.flatMap((beam, i) => beamMotes(i).map((mote) => ({ beam, mote, color: new THREE.Color(beam.color) })));
    const made: DustCloud = { motes, positions: new Float32Array(motes.length * 3), colors: new Float32Array(motes.length * 3) };
    fillDust(made, 0);
    return made;
  }, [beams]);
  const points = useRef<THREE.Points>(null);
  const drawnAt = useRef(0);

  useFrame(({ clock }) => {
    const t = dustTime(clock.elapsedTime, reducedMotion);
    const geometry = points.current?.geometry;
    if (!shown || !geometry || t === drawnAt.current) return; // hidden, or with reduced motion: nothing to do
    fillDust(cloud, t);
    geometry.attributes.position!.needsUpdate = true;
    geometry.attributes.color!.needsUpdate = true;
    drawnAt.current = t;
  });

  return (
    <points ref={points} frustumCulled={false} raycast={noRaycast} renderOrder={3}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[cloud.positions, 3]} />
        <bufferAttribute attach="attributes-color" args={[cloud.colors, 3]} />
      </bufferGeometry>
      <pointsMaterial map={sprite} size={MOTE_SIZE} sizeAttenuation vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}
