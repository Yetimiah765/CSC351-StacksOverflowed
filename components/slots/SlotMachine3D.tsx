'use client';

// SRS-307.8: the slot machine in 3D, in the casino floor's style (its carpet,
// red lacquer, gold and low warm light), seen from the player's stool. No
// people: just the machine, with dimmer machines either side of it in the row.
// Loaded with next/dynamic (ssr: false), like the floor, so three.js is only
// fetched where it's drawn.
//
// It keeps the 2D reels' timing: when `spinId` changes each reel turns from
// where it is and stops on the server's symbol in `reels`, left to right, the
// last at REEL_STOP_MS[2] (SRS-307.6), and `onStopped` fires then (on a timer,
// not on frames, so a hidden tab still finishes). The player picks the bet on
// the button deck and spins with its Spin button or the lever; the page lays
// the same controls over the view for the keyboard (SRS-NFR-109).

import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { carpetTexture } from '../casinoFloor/textures';
import { PAYTABLE, type SlotSymbolName } from '../../lib/slots';
import {
  CABINET,
  DECK,
  LEVER,
  MESSAGE_BOARD,
  PAYTABLE_STAND,
  REEL_FACES,
  REEL_SPINS,
  REEL_WINDOW,
  STOOL_VIEW,
  deckButtonX,
  faceHeight,
  faceRotation,
  landingRotation,
  leverPullAt,
  reelAxisZ,
  reelRotationAt,
  reelSymbol,
  reelX,
  boardMessage,
  type BoardMessage,
  type CameraPose,
  type MachineOutcome,
} from '../../lib/slots3d';

const LACQUER = '#9f1239';
const DARK_LACQUER = '#4c0519';
const GOLD = '#c9a227';
const CHIP_FILL: Record<number, string> = { 5: '#dc2626', 10: '#2563eb', 25: '#059669', 50: '#f97316', 100: '#3f3f46' };

/** The camera's view, top to bottom, and the least it may show across (for narrow screens), in degrees. */
const BASE_FOV = 40;
const SIDE_FOV = 62;
const MAX_FOV = 58;

const WINDOW = REEL_WINDOW;
const WINDOW_BOTTOM = CABINET.paylineHeight - WINDOW.height / 2;
const WINDOW_TOP = CABINET.paylineHeight + WINDOW.height / 2;
const DISPLAY_Y = WINDOW_BOTTOM - 0.07;

function canvas(width: number, height: number) {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return { element, ctx: element.getContext('2d')! };
}

/** A canvas-backed texture, colour-managed like the floor's. */
function canvasTexture(element: HTMLCanvasElement) {
  const map = new THREE.CanvasTexture(element);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

const EMOJI: Partial<Record<SlotSymbolName, string>> = { Cherry: '🍒', Lemon: '🍋', Orange: '🍊', Bell: '🔔' };

/** Draws one reel symbol, as the 2D reels show it, centred at (cx, cy) about `size` tall. */
function paintSymbol(ctx: CanvasRenderingContext2D, symbol: SlotSymbolName, cx: number, cy: number, size: number) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const emoji = EMOJI[symbol];
  if (emoji) {
    ctx.font = `${size * 0.82}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", serif`;
    ctx.fillText(emoji, cx, cy + size * 0.04);
  } else if (symbol === 'Bar') {
    const w = size * 1.5;
    const h = size * 0.56;
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(cx - w / 2, cy - h / 2, w, h, size * 0.08);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${size * 0.42}px Arial`;
    ctx.fillText('BAR', cx, cy + size * 0.02);
  } else {
    ctx.font = `900 ${size * 1.05}px Georgia, serif`;
    ctx.fillStyle = '#7f1d1d';
    ctx.fillText('7', cx, cy + size * 0.07);
    ctx.fillStyle = '#dc2626';
    ctx.fillText('7', cx, cy + size * 0.03);
  }
}

/** One face of a reel: the cream band with its symbol. */
function faceTexture(symbol: SlotSymbolName) {
  const W = 256;
  const H = Math.round((W * faceHeight()) / CABINET.reelWidth);
  const { element, ctx } = canvas(W, H);
  const band = ctx.createLinearGradient(0, 0, W, 0);
  band.addColorStop(0, '#d6d3c4');
  band.addColorStop(0.5, '#fffdf4');
  band.addColorStop(1, '#d6d3c4');
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, W, H);
  paintSymbol(ctx, symbol, W / 2, H / 2, H * 0.78);
  return canvasTexture(element);
}

const PAYTABLE_SIZE = {
  width: 768,
  height: Math.round((768 * (PAYTABLE_STAND.top - PAYTABLE_STAND.bottom)) / PAYTABLE_STAND.width),
};

/**
 * The paytable on its stand beside the machine (SRS-309.4): each winning
 * row's symbols, multiplier and what it pays at the selected bet. Once a
 * win's shown, its row lights up gold (SRS-308.2).
 */
function usePaytableTexture(bet: number | null, winningRow: number | null) {
  const surface = useMemo(() => canvas(PAYTABLE_SIZE.width, PAYTABLE_SIZE.height), []);
  const map = useMemo(() => canvasTexture(surface.element), [surface]);
  useEffect(() => {
    const { ctx } = surface;
    const { width: W, height: H } = PAYTABLE_SIZE;
    const bg = ctx.createRadialGradient(W / 2, H * 0.35, 20, W / 2, H * 0.35, H * 0.8);
    bg.addColorStop(0, '#4c0519');
    bg.addColorStop(1, '#12020a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 12;
    ctx.strokeRect(12, 12, W - 24, H - 24);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 66px Arial';
    ctx.shadowColor = '#f59e0b';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#fcd34d';
    ctx.fillText('PAYTABLE', W / 2, 78);
    ctx.shadowBlur = 0;
    ctx.font = 'bold 26px Arial';
    ctx.fillStyle = 'rgba(253,230,138,0.7)';
    ctx.fillText(bet === null ? 'Read along the payline' : `At your bet of ${bet.toLocaleString()}`, W / 2, 132, W - 80);
    const top = 170;
    const rowH = (H - top - 30) / PAYTABLE.length;
    PAYTABLE.forEach((row, i) => {
      const y = top + rowH * i + rowH / 2;
      const lit = i === winningRow;
      if (lit) {
        ctx.fillStyle = 'rgba(253,224,71,0.32)';
        ctx.fillRect(30, y - rowH / 2 + 4, W - 60, rowH - 8);
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 6;
        ctx.strokeRect(30, y - rowH / 2 + 4, W - 60, rowH - 8);
      }
      row.reels.forEach((symbol, r) => {
        const x = 104 + r * 104;
        ctx.fillStyle = '#fffdf4';
        ctx.beginPath();
        ctx.roundRect(x - 46, y - rowH / 2 + 12, 92, rowH - 24, 10);
        ctx.fill();
        if (symbol) {
          paintSymbol(ctx, symbol, x, y, rowH * 0.5);
        } else {
          ctx.fillStyle = '#52525b';
          ctx.font = 'bold 20px Arial';
          ctx.fillText('ANY', x, y - 11);
          ctx.fillText('OTHER', x, y + 12);
        }
      });
      ctx.textAlign = 'right';
      ctx.font = '900 50px Arial';
      ctx.fillStyle = lit ? '#fef08a' : '#fcd34d';
      ctx.fillText(`${row.multiplier}×`, W - 50, y - (bet === null ? 0 : 16), W - 420);
      if (bet !== null) {
        ctx.font = 'bold 28px "Courier New", monospace';
        ctx.fillStyle = lit ? '#ffffff' : '#fde68a';
        // A big bet's payout is squeezed to fit beside the symbols.
        ctx.fillText(`${(bet * row.multiplier).toLocaleString()} coins`, W - 50, y + 26, W - 420);
      }
      ctx.textAlign = 'center';
    });
    map.needsUpdate = true;
  }, [surface, map, bet, winningRow]);
  return map;
}

const BOARD_SIZE = { width: 1024, height: 320 };
const BOARD_COLOURS: Record<BoardMessage['tone'], { headline: string; detail: string; glow: string }> = {
  idle: { headline: '#fcd34d', detail: '#fde68a', glow: '#f59e0b' },
  spinning: { headline: '#7dd3fc', detail: '#bae6fd', glow: '#0ea5e9' },
  win: { headline: '#fde047', detail: '#6ee7b7', glow: '#facc15' },
  lose: { headline: '#f87171', detail: '#fca5a5', glow: '#dc2626' },
};

/** The LED message board's face: the message in lit dots, redrawn when it changes. */
function useBoardTexture(message: BoardMessage) {
  const surface = useMemo(() => canvas(BOARD_SIZE.width, BOARD_SIZE.height), []);
  const map = useMemo(() => canvasTexture(surface.element), [surface]);
  useEffect(() => {
    const { ctx } = surface;
    const { width: W, height: H } = BOARD_SIZE;
    const colours = BOARD_COLOURS[message.tone];
    ctx.fillStyle = '#050203';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Shrink a line to fit the board's width.
    const fit = (text: string, size: number, weight: string) => {
      let s = size;
      ctx.font = `${weight} ${s}px Arial`;
      while (ctx.measureText(text).width > W - 70 && s > 20) {
        s -= 4;
        ctx.font = `${weight} ${s}px Arial`;
      }
    };
    ctx.shadowColor = colours.glow;
    ctx.shadowBlur = 28;
    fit(message.headline, 170, '900');
    ctx.fillStyle = colours.headline;
    ctx.fillText(message.headline, W / 2, H * 0.42);
    ctx.shadowBlur = 14;
    fit(message.detail, 58, 'bold');
    ctx.fillStyle = colours.detail;
    ctx.fillText(message.detail, W / 2, H * 0.84);
    ctx.shadowBlur = 0;
    // The LED grid: dark lines between the dots.
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    for (let x = 0; x < W; x += 8) ctx.fillRect(x, 0, 2, H);
    for (let y = 0; y < H; y += 8) ctx.fillRect(0, y, W, 2);
    map.needsUpdate = true;
  }, [surface, map, message.headline, message.detail, message.tone]);
  return map;
}

/**
 * The message board over the reels: how the spin went, in big lit letters on
 * the machine itself (SRS-308.2). A win flashes and a loss pulses red once.
 */
function MessageBoard({ message, changedAt }: { message: BoardMessage; changedAt: React.MutableRefObject<number> }) {
  const map = useBoardTexture(message);
  const material = useRef<THREE.MeshStandardMaterial>(null);
  const height = MESSAGE_BOARD.top - MESSAGE_BOARD.bottom;
  const width = REEL_WINDOW.width + 0.05;
  useFrame(() => {
    if (!material.current) return;
    const t = (performance.now() - changedAt.current) / 1000;
    let glow = 1.1;
    if (message.tone === 'win') glow = Math.floor(t * 6) % 2 ? 1.9 : 0.9;
    else if (message.tone === 'lose') glow = 0.8 + 0.9 * Math.max(0, 1 - t / 0.9);
    else if (message.tone === 'spinning') glow = 1 + 0.25 * Math.sin(t * 9);
    material.current.emissiveIntensity = glow;
  });
  return (
    <group position={[0, (MESSAGE_BOARD.bottom + MESSAGE_BOARD.top) / 2, 0]}>
      {/* A chrome bezel round the board */}
      <mesh position={[0, 0, 0.004]}>
        <boxGeometry args={[width + 0.03, height + 0.03, 0.012]} />
        <meshStandardMaterial color="#d4d4d8" metalness={0.95} roughness={0.2} />
      </mesh>
      <mesh position={[0, 0, 0.011]}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial ref={material} map={map} emissiveMap={map} emissive="#ffffff" emissiveIntensity={1.1} color="#000000" />
      </mesh>
    </group>
  );
}

/** LED strips down the cabinet's front edges: warm at rest, racing gold on a win, a flash of red on a loss. */
function EdgeLights({ tone, changedAt }: { tone: BoardMessage['tone']; changedAt: React.MutableRefObject<number> }) {
  const materials = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const colour = useMemo(() => new THREE.Color(), []);
  useFrame(() => {
    const t = (performance.now() - changedAt.current) / 1000;
    let intensity = 0.6;
    colour.set('#fbbf24');
    if (tone === 'win') intensity = Math.floor(t * 8) % 2 ? 3 : 1;
    else if (tone === 'lose') {
      colour.set(t < 1 ? '#ef4444' : '#fbbf24');
      intensity = t < 1 ? 1.8 * (1 - t) + 0.6 : 0.6;
    } else if (tone === 'spinning') intensity = 1 + 0.5 * Math.sin(t * 12);
    materials.current.forEach((m) => {
      if (!m) return;
      m.emissive.copy(colour);
      m.emissiveIntensity = intensity;
    });
  });
  return (
    <>
      {[-1, 1].map((s, i) => (
        <mesh key={s} position={[s * (CABINET.width / 2), CABINET.height / 2 + 0.05, 0.004]}>
          <boxGeometry args={[0.022, CABINET.height - 0.2, 0.02]} />
          <meshStandardMaterial
            ref={(m) => {
              materials.current[i] = m;
            }}
            color="#fde68a"
            emissive="#fbbf24"
            emissiveIntensity={0.6}
            toneMapped={false}
          />
        </mesh>
      ))}
    </>
  );
}

const COINS = 36;
const COIN_SECONDS = 2.6;

/**
 * Coins fountaining up out of the reel window on a win, arcing over the front
 * of the machine and falling away past the deck (skipped with reduced motion).
 */
function CoinBurst({ startedAt }: { startedAt: React.MutableRefObject<number> }) {
  const coins = useRef<(THREE.Mesh | null)[]>([]);
  const flights = useMemo(
    () =>
      Array.from({ length: COINS }, (_, i) => ({
        vx: Math.sin(i * 2.4) * 0.42,
        vy: 0.9 + ((i * 37) % 10) / 14,
        vz: 0.12 + ((i * 53) % 10) / 40,
        spin: 5 + (i % 5) * 2,
        delay: (i % 9) * 0.09,
      })),
    [],
  );
  useFrame(() => {
    const t = (performance.now() - startedAt.current) / 1000;
    coins.current.forEach((coin, i) => {
      if (!coin) return;
      const f = flights[i];
      const k = t - f.delay;
      const y = CABINET.paylineHeight + f.vy * k - 1.4 * k * k;
      coin.visible = k > 0 && k < COIN_SECONDS && y > 0.1;
      if (!coin.visible) return;
      coin.position.set(f.vx * k, y, 0.06 + f.vz * k);
      coin.rotation.set(f.spin * k, f.spin * k * 0.6, 0);
    });
  });
  return (
    <>
      {flights.map((_, i) => (
        <mesh
          key={i}
          visible={false}
          ref={(m) => {
            coins.current[i] = m;
          }}
          castShadow
        >
          <cylinderGeometry args={[0.03, 0.03, 0.006, 20]} />
          <meshStandardMaterial color="#fde047" metalness={0.7} roughness={0.3} emissive="#ca8a04" emissiveIntensity={0.9} />
        </mesh>
      ))}
    </>
  );
}

/**
 * The paytable on its own lit stand (SRS-309.4), where the next machine along
 * would be, turned in towards the stool.
 */
function PaytableStand({ bet, winningRow }: { bet: number | null; winningRow: number | null }) {
  const map = usePaytableTexture(bet, winningRow);
  const { x, z, turn, width, bottom, top } = PAYTABLE_STAND;
  const height = top - bottom;
  return (
    <group position={[x, 0, z]} rotation={[0, turn, 0]}>
      {/* A pedestal and post */}
      <mesh position={[0, 0.04, -0.06]} receiveShadow castShadow>
        <boxGeometry args={[width * 0.7, 0.08, 0.36]} />
        <meshStandardMaterial color="#18181b" roughness={0.5} />
      </mesh>
      <mesh position={[0, bottom / 2, -0.06]} castShadow>
        <cylinderGeometry args={[0.035, 0.05, bottom, 16]} />
        <Gold />
      </mesh>
      {/* The lacquered case and its gold frame */}
      <mesh position={[0, bottom + height / 2, -0.06]} castShadow receiveShadow>
        <boxGeometry args={[width + 0.06, height + 0.06, 0.1]} />
        <Lacquer color={DARK_LACQUER} />
      </mesh>
      <mesh position={[0, bottom + height / 2, -0.008]}>
        <boxGeometry args={[width + 0.02, height + 0.02, 0.006]} />
        <Gold />
      </mesh>
      <mesh position={[0, bottom + height / 2, -0.004]}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial map={map} emissiveMap={map} emissive="#ffffff" emissiveIntensity={0.85} color="#000000" />
      </mesh>
    </group>
  );
}

/** The topper's neon title. */
function topperTexture() {
  const { element, ctx } = canvas(512, 160);
  ctx.fillStyle = '#12020a';
  ctx.fillRect(0, 0, 512, 160);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 italic 58px Arial';
  ctx.shadowColor = '#fb7185';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#ffe4e6';
  ctx.fillText('SLOT MACHINE', 256, 80);
  return canvasTexture(element);
}

/** A label for the top of a deck button. */
function buttonLabelTexture(text: string, fill: string) {
  const { element, ctx } = canvas(128, 128);
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 9;
  ctx.setLineDash([14, 11]);
  ctx.beginPath();
  ctx.arc(64, 64, 56, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${text.length > 3 ? 30 : 46}px Arial`;
  ctx.fillText(text, 64, 67);
  return canvasTexture(element);
}

export interface SlotDisplays {
  credits: string;
  bet: string;
  win: string;
  won: boolean;
}

/** The three LED displays under the reels, redrawn when their values change. */
function useDisplayTexture(displays: SlotDisplays) {
  const surface = useMemo(() => canvas(1024, 128), []);
  const map = useMemo(() => canvasTexture(surface.element), [surface]);
  useEffect(() => {
    const { ctx } = surface;
    ctx.fillStyle = '#1c0309';
    ctx.fillRect(0, 0, 1024, 128);
    const boxes: [string, string, boolean][] = [
      ['CREDITS', displays.credits, false],
      ['BET', displays.bet, false],
      ['WIN', displays.win, displays.won],
    ];
    boxes.forEach(([label, value, lit], i) => {
      const x = 12 + i * 337;
      ctx.fillStyle = '#000000';
      ctx.fillRect(x, 8, 325, 112);
      ctx.strokeStyle = '#3f3f46';
      ctx.lineWidth = 4;
      ctx.strokeRect(x, 8, 325, 112);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(253,230,138,0.75)';
      ctx.font = 'bold 22px Arial';
      ctx.fillText(label, x + 162, 32);
      ctx.font = 'bold 56px "Courier New", monospace';
      ctx.shadowColor = lit ? '#34d399' : '#f59e0b';
      ctx.shadowBlur = 14;
      ctx.fillStyle = lit ? '#6ee7b7' : '#fcd34d';
      ctx.fillText(value, x + 162, 80, 300); // squeezed to fit a long number
      ctx.shadowBlur = 0;
    });
    map.needsUpdate = true;
  }, [surface, map, displays.credits, displays.bet, displays.win, displays.won]);
  return map;
}

function Gold() {
  return <meshStandardMaterial color={GOLD} roughness={0.25} metalness={0.9} />;
}
function Lacquer({ color = LACQUER }: { color?: string }) {
  return <meshPhysicalMaterial color={color} roughness={0.28} metalness={0.35} clearcoat={0.8} clearcoatRoughness={0.25} />;
}

/** The carpet, as on the casino floor, and a dark wall behind the row of machines. */
function Room() {
  const map = useMemo(() => carpetTexture([10, 10]), []);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[24, 24]} />
        <meshStandardMaterial map={map} roughness={0.95} />
      </mesh>
      <mesh position={[0, 2.5, -1.2]}>
        <planeGeometry args={[24, 5]} />
        <meshStandardMaterial color="#120a12" roughness={0.9} />
      </mesh>
    </group>
  );
}

/**
 * A machine further along the bank, angled in towards the player's, lit
 * dimmer so the eye stays on the one being played. Just there for the room.
 */
function NeighbourMachine({
  side,
  color,
  textures,
}: {
  side: -1 | 1;
  color: string;
  textures: Record<SlotSymbolName, THREE.Texture>;
}) {
  const h = faceHeight();
  return (
    <group position={[side * 1.12, 0, 0.12]} rotation={[0, -side * 0.38, 0]}>
      <mesh position={[0, CABINET.height / 2, -CABINET.depth / 2]} castShadow receiveShadow>
        <boxGeometry args={[CABINET.width, CABINET.height, CABINET.depth]} />
        <Lacquer color={color} />
      </mesh>
      {[-1, 0, 1].flatMap((r) =>
        [-1, 0, 1].map((row) => {
          const symbol = reelSymbol(r + 1, (side < 0 ? 2 : 7) + row * 3 + r);
          return (
            <mesh key={`${r}${row}`} position={[r * (CABINET.reelWidth + CABINET.reelGap), CABINET.paylineHeight - row * h, 0.002]}>
              <planeGeometry args={[CABINET.reelWidth, h]} />
              <meshStandardMaterial
                map={textures[symbol]}
                emissiveMap={textures[symbol]}
                emissive="#ffffff"
                emissiveIntensity={0.1}
                color={row === 0 ? '#8a8a82' : '#4a4a45'}
              />
            </mesh>
          );
        }),
      )}
      <mesh position={[0, CABINET.height + 0.14, -CABINET.depth / 2 + 0.04]}>
        <boxGeometry args={[CABINET.width - 0.06, 0.26, CABINET.depth - 0.1]} />
        <meshStandardMaterial color="#3f1d0b" emissive={color} emissiveIntensity={0.35} />
      </mesh>
    </group>
  );
}

/**
 * One reel: a drum of REEL_FACES faces turning about its axis by
 * `rotation.current[index]`. Face k is painted at angle k * FACE_ANGLE, so a
 * rotation of faceRotation(k) brings it to the payline.
 */
function Reel({
  index,
  rotation,
  textures,
}: {
  index: number;
  rotation: React.MutableRefObject<number[]>;
  textures: Record<SlotSymbolName, THREE.Texture>;
}) {
  const drum = useRef<THREE.Group>(null);
  const r = CABINET.reelRadius;
  const h = faceHeight();
  useFrame(() => {
    if (drum.current) drum.current.rotation.x = rotation.current[index];
  });
  return (
    <group ref={drum} position={[reelX(index), CABINET.paylineHeight, reelAxisZ()]}>
      {Array.from({ length: REEL_FACES }, (_, face) => {
        const symbol = reelSymbol(index, face);
        return (
          <group key={face} rotation={[-faceRotation(face), 0, 0]}>
            <mesh position={[0, 0, r]}>
              <planeGeometry args={[CABINET.reelWidth, h * 1.002]} />
              <meshStandardMaterial
                map={textures[symbol]}
                emissiveMap={textures[symbol]}
                emissive="#ffffff"
                // Lit evenly from behind, like a real machine's reels, so no lamp glares on one of them.
                emissiveIntensity={0.32}
                roughness={0.9}
                metalness={0}
              />
            </mesh>
          </group>
        );
      })}
      {/* The drum's sides */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[(side * CABINET.reelWidth) / 2, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[r * 1.01, r * 1.01, 0.004, REEL_FACES]} />
          <meshStandardMaterial color="#27272a" metalness={0.6} roughness={0.4} />
        </mesh>
      ))}
    </group>
  );
}

/** The payline across the window, red, or gold and pulsing once a win's shown (SRS-308.1). */
function Payline({ won }: { won: boolean }) {
  const material = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (material.current) material.current.opacity = won ? 0.75 + 0.25 * Math.sin(clock.elapsedTime * 8) : 0.85;
  });
  return (
    <mesh position={[0, CABINET.paylineHeight, 0.004]}>
      <planeGeometry args={[WINDOW.width + 0.02, won ? 0.009 : 0.005]} />
      <meshBasicMaterial ref={material} color={won ? '#fcd34d' : '#ef4444'} transparent toneMapped={false} />
    </mesh>
  );
}

/** A gold frame round a winning reel's symbol on the payline (SRS-308.1). */
function WinFrame({ reel }: { reel: number }) {
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (group.current) group.current.scale.setScalar(1 + 0.03 * Math.sin(clock.elapsedTime * 7));
  });
  const w = CABINET.reelWidth + 0.01;
  const h = faceHeight() + 0.01;
  const t = 0.008;
  return (
    <group ref={group} position={[reelX(reel), CABINET.paylineHeight, 0.006]}>
      {[
        [0, h / 2, w, t],
        [0, -h / 2, w, t],
        [-w / 2, 0, t, h],
        [w / 2, 0, t, h],
      ].map(([x, y, sw, sh], i) => (
        <mesh key={i} position={[x, y, 0]}>
          <planeGeometry args={[sw, sh]} />
          <meshBasicMaterial color="#fde047" toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/** Sets the pointer to a hand while over something clickable. */
function usePointerCursor() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    document.body.style.cursor = over ? 'pointer' : '';
    return () => {
      document.body.style.cursor = '';
    };
  }, [over]);
  return {
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      setOver(true);
    },
    onPointerOut: () => setOver(false),
  };
}

/** A round button on the deck: pressable while `enabled`, lit while `lit`. */
function DeckButton({
  x,
  radius,
  label,
  fill,
  lit,
  enabled,
  onPress,
}: {
  x: number;
  radius: number;
  label: string;
  fill: string;
  lit: boolean;
  enabled: boolean;
  onPress: () => void;
}) {
  const face = useMemo(() => buttonLabelTexture(label, fill), [label, fill]);
  const hover = usePointerCursor();
  const [pressed, setPressed] = useState(false);
  return (
    <group position={[x, 0, 0]}>
      <mesh
        position={[0, 0.026 + (lit ? 0.006 : 0) - (pressed ? 0.008 : 0), 0]}
        // The cap's texture reads upright from the stool.
        rotation={[0, Math.PI / 2, 0]}
        castShadow
        {...(enabled ? hover : {})}
        onPointerDown={(e) => {
          if (!enabled) return;
          e.stopPropagation();
          setPressed(true);
        }}
        onPointerUp={() => setPressed(false)}
        onClick={(e) => {
          if (!enabled) return;
          e.stopPropagation();
          onPress();
        }}
      >
        <cylinderGeometry args={[radius, radius * 1.04, 0.024, 36]} />
        <meshStandardMaterial attach="material-0" color={fill} roughness={0.6} />
        <meshStandardMaterial
          attach="material-1"
          map={face}
          emissiveMap={face}
          emissive="#ffffff"
          emissiveIntensity={enabled ? (lit ? 0.85 : 0.3) : 0.08}
          roughness={0.75}
        />
        <meshStandardMaterial attach="material-2" color={fill} roughness={0.35} />
      </mesh>
      {lit && (
        <mesh position={[0, 0.0158, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[radius * 1.1, radius * 1.38, 40]} />
          <meshBasicMaterial color="#fcd34d" toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** The lever on the cabinet's right: a chrome arm with a red ball, swung down when pulled. */
function Lever({
  pulledAt,
  enabled,
  onPull,
}: {
  pulledAt: React.MutableRefObject<number>;
  enabled: boolean;
  onPull: () => void;
}) {
  const arm = useRef<THREE.Group>(null);
  const hover = usePointerCursor();
  useFrame(() => {
    if (!arm.current) return;
    arm.current.rotation.x = leverPullAt(performance.now() - pulledAt.current) * LEVER.pull;
  });
  const press = (e: ThreeEvent<MouseEvent>) => {
    if (!enabled) return;
    e.stopPropagation();
    onPull();
  };
  return (
    <group position={LEVER.pivot}>
      {/* The housing it turns in */}
      <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.055, 0.055, 0.07, 24]} />
        <meshStandardMaterial color="#d4d4d8" metalness={0.95} roughness={0.18} />
      </mesh>
      <group ref={arm}>
        <mesh position={[0.02, LEVER.length / 2, 0]} castShadow {...(enabled ? hover : {})} onClick={press}>
          <cylinderGeometry args={[0.014, 0.018, LEVER.length, 14]} />
          <meshStandardMaterial color="#e4e4e7" metalness={0.95} roughness={0.15} />
        </mesh>
        <mesh position={[0.02, LEVER.length + 0.04, 0]} castShadow {...(enabled ? hover : {})} onClick={press}>
          <sphereGeometry args={[0.055, 28, 28]} />
          <meshPhysicalMaterial color="#dc2626" roughness={0.18} clearcoat={1} emissive="#7f1d1d" emissiveIntensity={enabled ? 0.5 : 0} />
        </mesh>
      </group>
    </group>
  );
}

/** Chasing bulbs round the topper; quicker while spinning and after a win, like the 2D marquee. */
function Bulbs({ speed }: { speed: number }) {
  const count = 14;
  const materials = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  useFrame(({ clock }) => {
    const step = Math.floor(clock.elapsedTime * speed);
    materials.current.forEach((m, i) => {
      if (m) m.emissiveIntensity = (i + step) % 3 === 0 ? 2.6 : 0.5;
    });
  });
  const w = CABINET.width - 0.1;
  return (
    <group position={[0, CABINET.height + 0.3, 0.012]}>
      {Array.from({ length: count }, (_, i) => (
        <mesh key={i} position={[-w / 2 + (w * i) / (count - 1), 0, 0]}>
          <sphereGeometry args={[0.014, 12, 12]} />
          <meshStandardMaterial ref={(m) => {
              materials.current[i] = m;
            }} color="#fde68a" emissive="#fbbf24" emissiveIntensity={0.5} />
        </mesh>
      ))}
    </group>
  );
}

/** The cabinet: lacquered body framing the reel window, the displays, the deck, the topper. */
function Cabinet({
  displays,
  bulbSpeed,
  message,
  changedAt,
}: {
  displays: SlotDisplays;
  bulbSpeed: number;
  message: BoardMessage;
  changedAt: React.MutableRefObject<number>;
}) {
  const topper = useMemo(() => topperTexture(), []);
  const screen = useDisplayTexture(displays);
  const { width, height, depth } = CABINET;
  const side = (width - WINDOW.width) / 2;
  const back = -depth / 2;
  return (
    <group>
      {/* Below the window, above it, and either side: the body is built round the opening */}
      <mesh position={[0, WINDOW_BOTTOM / 2, back]} castShadow receiveShadow>
        <boxGeometry args={[width, WINDOW_BOTTOM, depth]} />
        <Lacquer />
      </mesh>
      <mesh position={[0, (WINDOW_TOP + height) / 2, back]} castShadow receiveShadow>
        <boxGeometry args={[width, height - WINDOW_TOP, depth]} />
        <Lacquer />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (width / 2 - side / 2), CABINET.paylineHeight, back]} castShadow>
          <boxGeometry args={[side, WINDOW.height, depth]} />
          <Lacquer />
        </mesh>
      ))}
      {/* Inside: a dark backing behind the reels and a lamp lighting them */}
      <mesh position={[0, CABINET.paylineHeight, -depth + 0.02]}>
        <planeGeometry args={[WINDOW.width, WINDOW.height]} />
        <meshStandardMaterial color="#050505" />
      </mesh>
      {/* Chrome frame and glass */}
      {[
        [0, WINDOW_TOP + 0.012, WINDOW.width + 0.05, 0.024],
        [0, WINDOW_BOTTOM - 0.012, WINDOW.width + 0.05, 0.024],
        [-WINDOW.width / 2 - 0.012, CABINET.paylineHeight, 0.024, WINDOW.height],
        [WINDOW.width / 2 + 0.012, CABINET.paylineHeight, 0.024, WINDOW.height],
      ].map(([x, y, w, h], i) => (
        <mesh key={i} position={[x, y, 0.006]} castShadow>
          <boxGeometry args={[w, h, 0.016]} />
          <meshStandardMaterial color="#e4e4e7" metalness={0.95} roughness={0.15} />
        </mesh>
      ))}
      <mesh position={[0, CABINET.paylineHeight, 0.002]}>
        <planeGeometry args={[WINDOW.width, WINDOW.height]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.035} depthWrite={false} />
      </mesh>
      {/* Payline arrows at each end of the window */}
      {[-1, 1].map((s) => (
        <mesh
          key={s}
          position={[s * (WINDOW.width / 2 + 0.045), CABINET.paylineHeight, 0.004]}
          rotation={[0, 0, s < 0 ? -Math.PI / 2 : Math.PI / 2]}
        >
          <coneGeometry args={[0.018, 0.034, 3]} />
          <meshBasicMaterial color="#ef4444" toneMapped={false} />
        </mesh>
      ))}

      {/* How the spin went, on the machine itself (SRS-308.2) */}
      <MessageBoard message={message} changedAt={changedAt} />

      {/* Credits, bet and win */}
      <mesh position={[0, DISPLAY_Y, 0.002]}>
        <planeGeometry args={[WINDOW.width + 0.05, (WINDOW.width + 0.05) / 8]} />
        <meshStandardMaterial map={screen} emissiveMap={screen} emissive="#ffffff" emissiveIntensity={0.9} />
      </mesh>

      {/* LED strips down the front edges */}
      <EdgeLights tone={message.tone} changedAt={changedAt} />

      {/* The topper: neon title in a gold box, ringed by bulbs */}
      <mesh position={[0, height + 0.17, back + 0.04]} castShadow>
        <boxGeometry args={[width, 0.34, depth - 0.08]} />
        <Lacquer color={DARK_LACQUER} />
      </mesh>
      <mesh position={[0, height + 0.15, 0.002]}>
        <planeGeometry args={[width - 0.08, 0.22]} />
        <meshStandardMaterial map={topper} emissiveMap={topper} emissive="#ffffff" emissiveIntensity={1.1} />
      </mesh>
      <Bulbs speed={bulbSpeed} />

      {/* The base under the deck */}
      <mesh position={[0, 0.04, 0.02]} receiveShadow>
        <boxGeometry args={[width + 0.04, 0.08, depth + 0.1]} />
        <meshStandardMaterial color="#18181b" roughness={0.5} />
      </mesh>
    </group>
  );
}

/** Puts the camera where `pose` says each frame, pulled back on a narrow screen so the machine fits across. */
function CameraRig({ pose }: { pose: CameraPose }) {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;
  const aspect = useThree((state) => state.size.width / Math.max(1, state.size.height));
  const look = useMemo(() => new THREE.Vector3(), []);
  const pullBack = useMemo(() => {
    const fov = Math.min(MAX_FOV, Math.max(BASE_FOV, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(SIDE_FOV) / 2) / aspect))));
    camera.fov = fov;
    camera.updateProjectionMatrix();
    const halfAcross = Math.atan(Math.tan(THREE.MathUtils.degToRad(fov) / 2) * aspect);
    const distance = Math.hypot(...pose.position.map((v, i) => v - pose.target[i]));
    // Wide enough for the cabinet and the lever on its right (the view's aimed a little left of the machine).
    return Math.max(1, (CABINET.width / 2 + 0.24 + Math.abs(pose.target[0])) / Math.tan(halfAcross) / distance);
  }, [aspect, camera, pose]);
  useFrame(() => {
    const { position, target } = pose;
    camera.position.set(
      target[0] + (position[0] - target[0]) * pullBack,
      target[1] + (position[1] - target[1]) * pullBack,
      target[2] + (position[2] - target[2]) * pullBack,
    );
    look.set(...target);
    camera.lookAt(look);
  });
  return null;
}

interface ReelSpin {
  from: number;
  to: number;
  startedAt: number;
  ms: number;
}

/** Works out each reel's rotation every frame from when its spin began. */
function ReelDriver({
  spins,
  rotation,
}: {
  spins: React.MutableRefObject<ReelSpin[]>;
  rotation: React.MutableRefObject<number[]>;
}) {
  useFrame(() => {
    const now = performance.now();
    spins.current.forEach((s, i) => {
      rotation.current[i] = reelRotationAt(s.from, s.to, now - s.startedAt, s.ms);
    });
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

const SYMBOLS: SlotSymbolName[] = ['Cherry', 'Lemon', 'Orange', 'Bell', 'Bar', 'Seven'];

export default function SlotMachine3D({
  reels,
  spinId,
  onStopped,
  winning = [],
  winningRow = null,
  betAmounts,
  bet,
  onBet,
  onSpin,
  canSpin,
  canChooseBet,
  displays,
  spinning,
  outcome,
}: {
  /** The symbols to show on the payline: the server's, once a spin is committed. */
  reels: SlotSymbolName[];
  /** Changes for each new spin, which turns the reels from where they are to `reels`. */
  spinId: number;
  /** Called once the last reel has stopped (SRS-309.5). */
  onStopped: () => void;
  /** The reels (0-2) that form the win, passed once they've stopped (SRS-308.1). */
  winning?: readonly number[];
  /** The paytable row the win came from, lit on the paytable stand (SRS-308.2), or null. */
  winningRow?: number | null;
  /** How the spin went, for the message board, the lights and the coins. */
  outcome: MachineOutcome;
  betAmounts: number[];
  bet: number | null;
  onBet: (amount: number) => void;
  onSpin: () => void;
  /** Whether Spin and the lever work now (SRS-307.4: not mid-spin, and the bet fits the balance). */
  canSpin: boolean;
  canChooseBet: boolean;
  displays: SlotDisplays;
  spinning: boolean;
}) {
  const textures = useMemo(
    () => Object.fromEntries(SYMBOLS.map((s) => [s, faceTexture(s)])) as unknown as Record<SlotSymbolName, THREE.Texture>,
    [],
  );
  const onStoppedRef = useRef(onStopped);
  onStoppedRef.current = onStopped;

  // Each reel's rotation, worked out each frame from when the spin began.
  const rotation = useRef<number[]>(reels.map((symbol, i) => landingRotation(i, 0, symbol, 0)));
  const spins = useRef<ReelSpin[]>(rotation.current.map((r) => ({ from: r, to: r, startedAt: 0, ms: 0 })));
  const pulledAt = useRef(-Infinity);

  useEffect(() => {
    if (spinId === 0) return;
    const reduced = prefersReducedMotion();
    const now = performance.now();
    pulledAt.current = reduced ? -Infinity : now;
    spins.current = reels.map((symbol, i) => {
      const from = rotation.current[i];
      const { ms, turns } = REEL_SPINS[i];
      return { from, to: landingRotation(i, from, symbol, turns), startedAt: now, ms: reduced ? 0 : ms };
    });
    const last = reduced ? 0 : REEL_SPINS[REEL_SPINS.length - 1].ms;
    const timer = window.setTimeout(() => {
      spins.current.forEach((s, i) => (rotation.current[i] = s.to));
      onStoppedRef.current();
    }, last);
    return () => window.clearTimeout(timer);
    // `reels` is set in the same render as `spinId`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spinId]);

  const won = winning.length > 0;
  const bulbSpeed = spinning ? 9 : won ? 12 : 3;
  const message = boardMessage(outcome);
  // When the board last changed, for its flashing, the edge lights and the coins.
  const changedAt = useRef(0);
  const coinsAt = useRef(-Infinity);
  useEffect(() => {
    changedAt.current = performance.now();
    if (message.tone === 'win' && !prefersReducedMotion()) coinsAt.current = performance.now();
  }, [message.tone, message.headline]);

  return (
    <div className="relative h-full w-full">
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ fov: BASE_FOV, near: 0.05, far: 40, position: STOOL_VIEW.position }}
        gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 0.95 }}
        aria-label="Slot machine. Choose a bet on the button deck, then press Spin or pull the lever."
      >
        <color attach="background" args={['#07060a']} />
        <fog attach="fog" args={['#07060a', 3.5, 9]} />
        {/* Lit low and warm like the casino floor, with a pool of light on the machine */}
        <ambientLight intensity={0.3} color="#ffe7c2" />
        <hemisphereLight args={['#ffe0b0', '#1a1020', 0.3]} />
        <spotLight
          position={[-0.6, 3.8, 1.6]}
          angle={0.6}
          penumbra={0.75}
          intensity={13}
          distance={10}
          decay={2}
          color="#ffe2b8"
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-bias={-0.0004}
        />
        <ReelDriver spins={spins} rotation={rotation} />
        <Room />
        <PaytableStand bet={bet} winningRow={winningRow} />
        <NeighbourMachine side={1} color="#064e3b" textures={textures} />
        <Cabinet displays={displays} bulbSpeed={bulbSpeed} message={message} changedAt={changedAt} />
        <CoinBurst startedAt={coinsAt} />
        {[0, 1, 2].map((i) => (
          <Reel key={i} index={i} rotation={rotation} textures={textures} />
        ))}
        <Payline won={won} />
        {winning.map((i) => (
          <WinFrame key={i} reel={i} />
        ))}

        {/* The button deck, sloped towards the player */}
        <group position={[0, DECK.y, DECK.z]} rotation={[DECK.tilt, 0, 0]}>
          <mesh castShadow receiveShadow>
            <boxGeometry args={[DECK.width + 0.06, 0.03, DECK.depth]} />
            <meshStandardMaterial color="#27272a" roughness={0.45} metalness={0.3} />
          </mesh>
          <mesh position={[0, 0, DECK.depth / 2]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.018, 0.018, DECK.width + 0.06, 12]} />
            <Gold />
          </mesh>
          {betAmounts.map((amount, i) => (
            <DeckButton
              key={amount}
              x={deckButtonX(i, betAmounts.length)}
              radius={DECK.buttonRadius}
              label={String(amount)}
              fill={CHIP_FILL[amount] ?? '#475569'}
              lit={bet === amount}
              enabled={canChooseBet}
              onPress={() => onBet(amount)}
            />
          ))}
          <DeckButton
            x={DECK.spin.x}
            radius={DECK.spin.radius}
            label="SPIN"
            fill="#b91c1c"
            lit={false}
            enabled={canSpin}
            onPress={onSpin}
          />
        </group>
        {/* The deck's front, down to the base */}
        <mesh position={[0, DECK.y / 2, DECK.z - 0.04]} castShadow receiveShadow>
          <boxGeometry args={[CABINET.width, DECK.y, 0.12]} />
          <Lacquer color={DARK_LACQUER} />
        </mesh>

        <Lever pulledAt={pulledAt} enabled={canSpin} onPull={onSpin} />
        <CameraRig pose={STOOL_VIEW} />
      </Canvas>
    </div>
  );
}

