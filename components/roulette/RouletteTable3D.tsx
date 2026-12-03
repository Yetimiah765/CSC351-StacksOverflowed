'use client';

// SRS-302.9: the roulette table, wheel and ball in 3D, in the casino floor's
// style (its carpet, wood, felt, gold and low warm light), seen from a
// player's seat. No people: just the game. The page lays the betting
// controls over it. Loaded with next/dynamic (ssr: false), like the floor,
// so three.js is only fetched where it's drawn.
//
// It takes the same props as the 2D RouletteWheel and keeps its timing: the
// wheel stops on `target` SPIN_MS after `spinId` changes (SRS-302.7), the
// camera closes in over the winning pocket with the ball in it and holds
// (SRS-303.4), and `onStopped` fires as it pulls back out (SRS-303.1). The
// stop runs on a timer, not on frames, so a hidden tab still finishes.

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { carpetTexture } from '../casinoFloor/textures';
import { WHEEL_ORDER, pocketColor } from '../../lib/roulette/bets';
import { CLOSEUP_MS, CLOSEUP_ZOOM_MS, SPIN_MS } from '../../lib/roulette/wheel';
import {
  MARKER_ANGLE,
  POCKET_ANGLE,
  SEAT_VIEW,
  TABLE,
  blendPose,
  closeUpView,
  landingAngle,
  pocketAngle,
  wheelRotationAt,
  winningPocketPosition,
  type CameraPose,
} from '../../lib/roulette/wheel3d';

const WOOD = '#5a2f14';
const DARK_WOOD = '#3b1d0c';
const GOLD = '#c9a227';
const FELT = '#14612f';
const POCKET_FILL = { green: '#15803d', red: '#b91c1c', black: '#111111' } as const;
const COLOR_NAME = { green: 'Green', red: 'Red', black: 'Black' } as const;

// The pocket ring's inner and outer radius, and its canvas.
const RING_INNER = 0.3;
const RING_OUTER = 0.47;
const RING_SIZE = 1024;

type Phase = 'idle' | 'spinning' | 'closeup' | 'leaving';

/** The camera's view, top to bottom, and the least it may show across (for narrow screens), in degrees. */
const BASE_FOV = 42;
const SIDE_FOV = 46;

/** A canvas-backed texture, colour-managed like the floor's. */
function canvasTexture(element: HTMLCanvasElement) {
  const map = new THREE.CanvasTexture(element);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

/**
 * The pocket ring, painted in the real wheel's order. A RingGeometry maps the
 * canvas flat onto the ring, so a point painted at canvas angle a (clockwise
 * on the canvas) lands at angle a round the wheel, measured from +x towards
 * +z, once the ring is laid flat: the same angle pocketAngle() gives.
 */
function pocketRingTexture() {
  const element = document.createElement('canvas');
  element.width = element.height = RING_SIZE;
  const ctx = element.getContext('2d')!;
  const c = RING_SIZE / 2;
  const scale = c / RING_OUTER;
  const inner = RING_INNER * scale;
  const outer = c;
  ctx.fillStyle = DARK_WOOD;
  ctx.fillRect(0, 0, RING_SIZE, RING_SIZE);
  WHEEL_ORDER.forEach((n, i) => {
    const mid = pocketAngle(i);
    const a0 = mid - POCKET_ANGLE / 2;
    const a1 = mid + POCKET_ANGLE / 2;
    ctx.fillStyle = POCKET_FILL[pocketColor(n)];
    ctx.beginPath();
    ctx.arc(c, c, outer, a0, a1);
    ctx.arc(c, c, inner, a1, a0, true);
    ctx.closePath();
    ctx.fill();
    // The number near the outer edge, its top towards the middle, so the
    // pocket nearest the player (the winning one, under the marker) reads upright.
    ctx.save();
    ctx.translate(c + Math.cos(mid) * (outer - 34), c + Math.sin(mid) * (outer - 34));
    ctx.rotate(mid - Math.PI / 2);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 34px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), 0, 0);
    ctx.restore();
  });
  // Gold rings either side of the numbers, and round the pockets' floor.
  ctx.strokeStyle = '#e6c35c';
  ctx.lineWidth = 4;
  for (const r of [outer - 3, outer - 66, inner + 2]) {
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  return canvasTexture(element);
}

/** The betting layout printed on the felt: 0, three lines of twelve, the columns, dozens and even-money spots. */
function layoutTexture() {
  const W = 1536;
  const H = 640;
  const element = document.createElement('canvas');
  element.width = W;
  element.height = H;
  const ctx = element.getContext('2d')!;
  ctx.fillStyle = FELT;
  ctx.fillRect(0, 0, W, H);
  // A little fibre in the cloth.
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.035})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 2, 2);
  }
  const left = 150;
  const top = 60;
  const cell = 95;
  const rowH = 120;
  ctx.strokeStyle = '#f1e6c8';
  ctx.lineWidth = 4;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const box = (x: number, y: number, w: number, h: number, label: string, fill?: string, size = 44) => {
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, w, h);
    }
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = '#f8fafc';
    ctx.font = `bold ${size}px Arial`;
    ctx.fillText(label, x + w / 2, y + h / 2);
  };
  box(left - 110, top, 110, rowH * 3, '0', POCKET_FILL.green, 56);
  for (let n = 1; n <= 36; n++) {
    const col = Math.ceil(n / 3) - 1;
    const row = 2 - ((n - 1) % 3);
    box(left + col * cell, top + row * rowH, cell, rowH, String(n), POCKET_FILL[pocketColor(n)]);
  }
  for (let r = 0; r < 3; r++) box(left + 12 * cell, top + r * rowH, 120, rowH, '2:1', undefined, 36);
  const dozenY = top + rowH * 3;
  ['1st 12', '2nd 12', '3rd 12'].forEach((label, i) => box(left + i * 4 * cell, dozenY, cell * 4, 80, label, undefined, 38));
  const evenY = dozenY + 80;
  ['1-18', 'EVEN', '', '', 'ODD', '19-36'].forEach((label, i) => {
    box(left + i * 2 * cell, evenY, cell * 2, 80, label, undefined, 34);
    if (i === 2 || i === 3) {
      const cx = left + i * 2 * cell + cell;
      const cy = evenY + 40;
      ctx.fillStyle = i === 2 ? POCKET_FILL.red : POCKET_FILL.black;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 28);
      ctx.lineTo(cx + 44, cy);
      ctx.lineTo(cx, cy + 28);
      ctx.lineTo(cx - 44, cy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  });
  return canvasTexture(element);
}

function Wood({ color = WOOD }: { color?: string }) {
  return <meshStandardMaterial color={color} roughness={0.35} metalness={0.1} />;
}
function Gold() {
  return <meshStandardMaterial color={GOLD} roughness={0.25} metalness={0.9} />;
}

/** The carpet round the table, as on the casino floor. */
function Floor() {
  const map = useMemo(() => carpetTexture([10, 10]), []);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[24, 24]} />
      <meshStandardMaterial map={map} roughness={0.95} />
    </mesh>
  );
}

/** The table: a wooden body, the printed felt, a padded rail on the player's side. */
function Table() {
  const felt = useMemo(() => layoutTexture(), []);
  const { width, depth, height } = TABLE;
  return (
    <group>
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[width, height, depth]} />
        <Wood />
      </mesh>
      <mesh position={[0, height + 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[width - 0.1, depth - 0.1]} />
        <meshPhysicalMaterial color={FELT} roughness={0.92} sheen={1} sheenColor="#5fbf86" sheenRoughness={0.55} />
      </mesh>
      <mesh position={[0.42, height + 0.004, 0.05]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[1.62, 0.68]} />
        <meshPhysicalMaterial map={felt} roughness={0.92} sheen={1} sheenColor="#5fbf86" sheenRoughness={0.55} />
      </mesh>
      {/* Padded leather rail along the player's side */}
      <mesh position={[0, height + 0.03, depth / 2 - 0.02]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <capsuleGeometry args={[0.055, width - 0.1, 8, 16]} />
        <meshPhysicalMaterial color="#1a0f0a" roughness={0.42} clearcoat={0.55} clearcoatRoughness={0.4} />
      </mesh>
    </group>
  );
}

/**
 * The wheel in its bowl. The bowl, its gold rim and the marker stay still;
 * the pockets, frets, cone and turret turn by `rotation` each frame.
 */
function Wheel({ rotation, showBall }: { rotation: React.MutableRefObject<number>; showBall: boolean }) {
  const ring = useMemo(() => pocketRingTexture(), []);
  const turning = useRef<THREE.Group>(null);
  const [x, y, z] = TABLE.wheel;

  useFrame(() => {
    if (turning.current) turning.current.rotation.y = rotation.current;
  });

  const ball = winningPocketPosition();

  return (
    <group>
      {/* The bowl and the ball track round the pockets */}
      <mesh position={[x, y, z]} castShadow receiveShadow>
        <cylinderGeometry args={[0.62, 0.56, 0.2, 72]} />
        <Wood color={DARK_WOOD} />
      </mesh>
      <mesh position={[x, y + 0.101, z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <ringGeometry args={[RING_OUTER, 0.6, 72]} />
        <meshStandardMaterial color={WOOD} roughness={0.25} metalness={0.15} />
      </mesh>
      <mesh position={[x, y + 0.105, z]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.6, 0.022, 12, 72]} />
        <Gold />
      </mesh>
      {/* The marker the winning pocket stops under */}
      <mesh
        position={[x + Math.cos(MARKER_ANGLE) * 0.6, y + 0.14, z + Math.sin(MARKER_ANGLE) * 0.6]}
        rotation={[Math.PI, 0, 0]}
      >
        <coneGeometry args={[0.03, 0.06, 4]} />
        <Gold />
      </mesh>

      <group ref={turning} position={[x, TABLE.pocketHeight - 0.005, z]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <ringGeometry args={[RING_INNER, RING_OUTER, 111, 1]} />
          <meshStandardMaterial map={ring} roughness={0.35} metalness={0.15} />
        </mesh>
        {/* The frets between the pockets */}
        {WHEEL_ORDER.map((_, i) => {
          const a = pocketAngle(i) - POCKET_ANGLE / 2;
          const r = (RING_INNER + RING_OUTER) / 2;
          return (
            <mesh key={i} position={[Math.cos(a) * r, 0.008, Math.sin(a) * r]} rotation={[0, -a, 0]} castShadow>
              <boxGeometry args={[RING_OUTER - RING_INNER - 0.02, 0.014, 0.004]} />
              <Gold />
            </mesh>
          );
        })}
        {/* The cone and the turret at the middle */}
        <mesh position={[0, 0.03, 0]} castShadow>
          <cylinderGeometry args={[0.08, RING_INNER, 0.06, 72]} />
          <Wood />
        </mesh>
        <mesh position={[0, 0.1, 0]} castShadow>
          <coneGeometry args={[0.06, 0.1, 24]} />
          <Gold />
        </mesh>
        {[0, Math.PI / 2].map((a) => (
          <mesh key={a} position={[0, 0.085, 0]} rotation={[0, a, Math.PI / 2]} castShadow>
            <capsuleGeometry args={[0.009, 0.16, 4, 8]} />
            <Gold />
          </mesh>
        ))}
      </group>

      {/* The ball, in the winning pocket once the wheel has stopped */}
      {showBall && (
        <mesh position={[ball[0], ball[1] + 0.016, ball[2]]} castShadow>
          <sphereGeometry args={[0.016, 20, 20]} />
          <meshPhysicalMaterial color="#ffffff" roughness={0.08} clearcoat={1} />
        </mesh>
      )}
    </group>
  );
}

/** Puts the camera where `pose` says each frame. */
function CameraRig({ pose }: { pose: React.MutableRefObject<() => CameraPose> }) {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;
  const aspect = useThree((state) => state.size.width / Math.max(1, state.size.height));
  const look = useMemo(() => new THREE.Vector3(), []);
  // On a tall, narrow screen (a phone) widen the view so the whole wheel still fits across it.
  useEffect(() => {
    const across = THREE.MathUtils.degToRad(SIDE_FOV);
    const tall = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(across / 2) / aspect));
    camera.fov = Math.min(80, Math.max(BASE_FOV, tall));
    camera.updateProjectionMatrix();
  }, [aspect, camera]);
  useFrame(() => {
    const { position, target } = pose.current();
    camera.position.set(...position);
    look.set(...target);
    camera.lookAt(look);
  });
  return null;
}

function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export default function RouletteTable3D({
  target,
  spinId,
  onStopped,
}: {
  target: number | null;
  spinId: number;
  onStopped: () => void;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  const onStoppedRef = useRef(onStopped);
  onStoppedRef.current = onStopped;

  // The wheel's rotation, worked out each frame from when the spin began.
  const rotation = useRef(0);
  const spin = useRef({ from: 0, to: 0, startedAt: 0, ms: SPIN_MS });
  // When the camera began its latest move, and which way.
  const cameraMove = useRef<{ phase: Phase; startedAt: number }>({ phase: 'idle', startedAt: 0 });
  const pendingStop = useRef(false);
  const timers = useRef<number[]>([]);

  const pose = useRef<() => CameraPose>(() => SEAT_VIEW);
  pose.current = () => {
    const now = performance.now();
    const s = spin.current;
    rotation.current = wheelRotationAt(s.from, s.to, now - s.startedAt, s.ms);
    const move = cameraMove.current;
    const zoomMs = prefersReducedMotion() ? 0 : CLOSEUP_ZOOM_MS;
    const k = zoomMs === 0 ? 1 : (now - move.startedAt) / zoomMs;
    if (move.phase === 'closeup') return blendPose(SEAT_VIEW, closeUpView(), k);
    if (move.phase === 'leaving') return blendPose(closeUpView(), SEAT_VIEW, k);
    return SEAT_VIEW;
  };

  function later(fn: () => void, ms: number) {
    timers.current.push(window.setTimeout(fn, ms));
  }

  useEffect(() => {
    if (spinId === 0 || target === null) return;
    const reduced = prefersReducedMotion();
    const ms = reduced ? 0 : SPIN_MS;
    const from = rotation.current;
    spin.current = { from, to: landingAngle(from, target), startedAt: performance.now(), ms };
    cameraMove.current = { phase: 'spinning', startedAt: performance.now() };
    pendingStop.current = true;
    setPhase('spinning');

    // The wheel has stopped: close in, hold, then pull back out (SRS-303.4).
    const stop = () => {
      if (!pendingStop.current) return;
      pendingStop.current = false;
      rotation.current = spin.current.to;
      cameraMove.current = { phase: 'closeup', startedAt: performance.now() };
      setPhase('closeup');
      later(() => {
        cameraMove.current = { phase: 'leaving', startedAt: performance.now() };
        setPhase('leaving');
        onStoppedRef.current();
      }, CLOSEUP_MS);
    };
    const timer = window.setTimeout(stop, ms);
    return () => window.clearTimeout(timer);
  }, [spinId, target]);

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const showBall = phase !== 'spinning' && target !== null && spinId > 0;
  const closeUp = phase === 'closeup' && target !== null;

  return (
    <div className="relative h-full w-full" data-closeup={closeUp ? 'true' : undefined}>
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ fov: BASE_FOV, near: 0.05, far: 60, position: SEAT_VIEW.position }}
        gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 0.95 }}
        aria-label="Roulette table and wheel"
        role="img"
      >
        <color attach="background" args={['#07060a']} />
        <fog attach="fog" args={['#07060a', 4, 11]} />
        {/* Lit low and warm like the casino floor, with a pool of light over the table */}
        <ambientLight intensity={0.35} color="#ffe7c2" />
        <hemisphereLight args={['#ffe0b0', '#1a1020', 0.35]} />
        <spotLight
          position={[0.2, 4.2, 1.2]}
          angle={0.62}
          penumbra={0.6}
          intensity={22}
          distance={12}
          decay={2}
          color="#ffe2b8"
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-bias={-0.0004}
        />
        <pointLight position={[TABLE.wheel[0], 2.2, 0.6]} intensity={6} distance={4} color="#ffd9a0" />
        <Floor />
        <Table />
        <Wheel rotation={rotation} showBall={showBall} />
        <CameraRig pose={pose} />
      </Canvas>

      {closeUp && (
        <div aria-live="polite" className="pointer-events-none absolute inset-x-0 top-[13%] flex justify-center">
          <span
            className={`rounded-full border-2 border-amber-300 px-5 py-1.5 text-2xl font-black text-white shadow-lg ${
              { green: 'bg-emerald-600', red: 'bg-red-700', black: 'bg-slate-950' }[pocketColor(target)]
            }`}
          >
            {target} {COLOR_NAME[pocketColor(target)]}
          </span>
        </div>
      )}
    </div>
  );
}
