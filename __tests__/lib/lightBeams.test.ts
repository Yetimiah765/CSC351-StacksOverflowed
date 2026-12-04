import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { COLS, FLOOR_OBJECTS, ROWS, TILE_METRES } from '../../lib/casinoFloor';
import {
  BEAM_ANGLE,
  BEAM_TOP_RADIUS,
  DUST_HIGH,
  DUST_LOW,
  LAMP_HEIGHT,
  MOTES_PER_BEAM,
  SPOT_ANGLE,
  beamGlowAt,
  beamMotes,
  beamRadiusAt,
  dustTime,
  hasBeam,
  lampColor,
  lightBeams,
  moteBrightness,
  motePosition,
} from '../../lib/lightBeams';

// SRS-107.17: each game's light on the casino floor shows as a soft beam of
// light through faintly hazy air, from its lamp down to the game, with specks
// of dust drifting slowly through it, which hold still with reduced motion.

const READ = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const GAMES = ['poker', 'blackjack', 'roulette', 'slots', 'sports-betting'];
const SECONDS = Array.from({ length: 121 }, (_, i) => i * 2.5); // five minutes, every 2.5 s

describe('Light beams over the games (SRS-107.17)', () => {
  it('shine down over every game on the floor, one each, centred on it, in the colour of its light', () => {
    const beams = lightBeams();
    expect(beams.map((beam) => beam.id).sort()).toEqual([...GAMES].sort());
    for (const beam of beams) {
      const game = FLOOR_OBJECTS.find((object) => object.id === beam.id)!;
      expect(beam.x).toBeCloseTo((game.x + game.w / 2 - COLS / 2) * TILE_METRES);
      expect(beam.z).toBeCloseTo((game.y + game.h / 2 - ROWS / 2) * TILE_METRES);
      expect(beam.color).toBe(lampColor(game.kind));
    }
  });

  it('leave out the bar and the shop, under their own ceilings, and the decoration', () => {
    for (const object of FLOOR_OBJECTS) expect(hasBeam(object), object.id).toBe(GAMES.includes(object.kind));
  });

  it("come from the games' own spotlights: the lights use the same lamp height, angle and colours", () => {
    const scene = READ('components/casinoFloor/Scene.tsx');
    expect(scene).toContain('position={[x, LAMP_HEIGHT, z]} angle={SPOT_ANGLE}');
    expect(scene).toContain('color={lampColor(object.kind)}');
    expect(lampColor('slots')).toBe('#ffd1e8');
    expect(lampColor('poker')).toBe('#ffe8c2');
    expect(lampColor('bar')).toBe('#ffc27a');
  });

  it('widen from the lens to the floor, staying inside the light the spotlight casts', () => {
    expect(beamRadiusAt(LAMP_HEIGHT)).toBeCloseTo(BEAM_TOP_RADIUS);
    expect(beamRadiusAt(2)).toBeGreaterThan(beamRadiusAt(3));
    expect(beamRadiusAt(0)).toBeGreaterThan(beamRadiusAt(1));
    expect(BEAM_ANGLE).toBeLessThan(SPOT_ANGLE);
    expect(beamRadiusAt(0)).toBeLessThan(BEAM_TOP_RADIUS + LAMP_HEIGHT * Math.tan(SPOT_ANGLE));
    // Above the lamp and below the floor it's no wider or narrower than at them.
    expect(beamRadiusAt(LAMP_HEIGHT + 1)).toBeCloseTo(BEAM_TOP_RADIUS);
    expect(beamRadiusAt(-1)).toBeCloseTo(beamRadiusAt(0));
  });

  it('are brightest at the lamp and fade towards the floor without going out', () => {
    expect(beamGlowAt(LAMP_HEIGHT)).toBeCloseTo(1);
    expect(beamGlowAt(3)).toBeGreaterThan(beamGlowAt(1));
    expect(beamGlowAt(0)).toBeGreaterThan(0);
    expect(beamGlowAt(0)).toBeLessThan(0.3);
  });

  it('carry specks of dust that always stay inside their beam, above the tables and below the lamp', () => {
    lightBeams().forEach((beam, i) => {
      const motes = beamMotes(i);
      expect(motes).toHaveLength(MOTES_PER_BEAM);
      for (const mote of motes) {
        for (const t of SECONDS) {
          const at = motePosition(beam, mote, t);
          expect(at.y).toBeGreaterThanOrEqual(DUST_LOW - 1e-9);
          expect(at.y).toBeLessThanOrEqual(DUST_HIGH + 1e-9);
          expect(Math.hypot(at.x - beam.x, at.z - beam.z)).toBeLessThan(beamRadiusAt(at.y));
        }
      }
    });
  });

  it('spread the dust through the whole beam, laid out the same on every visit', () => {
    const motes = beamMotes(0);
    const heights = motes.map((mote) => mote.height);
    expect(Math.min(...heights)).toBeLessThan(DUST_LOW + 0.8);
    expect(Math.max(...heights)).toBeGreaterThan(DUST_HIGH - 0.8);
    expect(motes.some((mote) => mote.out < 0.3)).toBe(true);
    expect(motes.some((mote) => mote.out > 0.7)).toBe(true);
    expect(beamMotes(0)).toEqual(motes);
    expect(beamMotes(1)).not.toEqual(motes);
  });

  it('drift the dust slowly: every speck moves, and none faster than a few centimetres a second', () => {
    const beam = lightBeams()[0]!;
    for (const mote of beamMotes(0)) {
      let moved = 0;
      for (let t = 0; t < 60; t += 0.1) {
        const from = motePosition(beam, mote, t);
        const to = motePosition(beam, mote, t + 0.1);
        const speed = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) / 0.1;
        expect(speed).toBeLessThan(0.2);
        moved += speed * 0.1;
      }
      expect(moved).toBeGreaterThan(0.05);
    }
  });

  it('let the dust catch the light now and then, more near the lamp and less at the edge of the beam', () => {
    const [first] = beamMotes(0);
    const glints = SECONDS.map((t) => moteBrightness(first!, 3, t));
    expect(Math.max(...glints)).toBeGreaterThan(Math.min(...glints) + 0.1);
    for (const mote of beamMotes(0)) {
      for (const t of [0, 7, 19]) {
        const high = moteBrightness(mote, 3.8, t);
        expect(high).toBeGreaterThan(0);
        expect(high).toBeLessThanOrEqual(1);
        expect(high).toBeGreaterThan(moteBrightness(mote, 1.2, t));
      }
    }
    const middle = { ...first!, out: 0 };
    const edge = { ...first!, out: 0.9 };
    expect(moteBrightness(middle, 3, 0)).toBeGreaterThan(moteBrightness(edge, 3, 0));
  });

  it('hold the dust and the haze still when the device asks for reduced motion', () => {
    expect(dustTime(42.5, false)).toBe(42.5);
    for (const seconds of SECONDS) expect(dustTime(seconds, true)).toBe(0);
    const beam = lightBeams()[0]!;
    const mote = beamMotes(0)[0]!;
    const still = motePosition(beam, mote, dustTime(0, true));
    expect(motePosition(beam, mote, dustTime(90, true))).toEqual(still);
    const floor = READ('components/casinoFloor/CasinoFloor.tsx');
    expect(floor).toContain('reducedMotion={prefersReducedMotion()}');
    const beams = READ('components/casinoFloor/LightBeams.tsx');
    expect(beams).toContain('time.value = dustTime(clock.elapsedTime, reducedMotion);');
    expect(beams).toContain('const t = dustTime(clock.elapsedTime, reducedMotion);');
  });

  it('show at the high graphics quality only, by hiding them, which rebuilds no shader; the lamps are always there', () => {
    const beams = READ('components/casinoFloor/LightBeams.tsx');
    expect(beams).toContain("<group visible={quality === 'high'}>");
    expect(beams).toMatch(/\{beams\.map\(\(beam\) => \(\s*<Lamp key=\{beam\.id\} beam=\{beam\} \/>\s*\)\)\}\s*\{\/\*[^*]*\*\/\}\s*<group visible=\{quality === 'high'\}>/);
  });

  it("can't catch a click meant for the floor: outside the click group, and never raycast", () => {
    const scene = READ('components/casinoFloor/Scene.tsx');
    const clickGroup = scene.indexOf('<group onClick={handleFloorClick}>');
    const beams = scene.indexOf('<LightBeams reducedMotion={reducedMotion} />');
    expect(beams).toBeGreaterThan(-1);
    expect(beams).toBeLessThan(clickGroup);
    const component = READ('components/casinoFloor/LightBeams.tsx');
    const meshes = component.match(/<(mesh|points)\b[^>]*>/g)!;
    expect(meshes.length).toBeGreaterThanOrEqual(6);
    for (const mesh of meshes) expect(mesh).toContain('raycast={noRaycast}');
  });

  it("never let the beam's shader make a NaN, which the bloom would smear over the whole view", () => {
    const component = READ('components/casinoFloor/LightBeams.tsx');
    expect(component).toContain('pow(clamp(1.0 - vDown, 0.0, 1.0), 1.6)');
    expect(component).toContain('gl_FragColor = vec4(uColor, clamp(alpha, 0.0, 1.0));');
  });
});
