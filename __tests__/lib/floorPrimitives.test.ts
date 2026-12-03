import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { applyProps } from '@react-three/fiber';
import { Effect } from 'postprocessing';
import { describe, expect, it } from 'vitest';

// Bug #1261 (SRS-107.10): leaving the casino floor for another page threw
// "effect.dispose is not a function". The bar's drink effect was put in the
// scene as <primitive object={effect} dispose={null} />, and React Three Fiber
// copies a dispose={null} prop onto the object itself, replacing its dispose
// method with null, so the effect's own cleanup called null.

const ROOT = join(__dirname, '../..');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return path.endsWith('.tsx') ? [path] : [];
  });
}

describe('Leaving the casino floor raises no error (bug #1261, SRS-107.10)', () => {
  it("is needed because a dispose={null} prop replaces the object's own dispose method", () => {
    const effect = new Effect('Probe', 'void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) { outputColor = inputColor; }');
    expect(typeof effect.dispose).toBe('function');
    applyProps(effect as unknown as Parameters<typeof applyProps>[0], { dispose: null });
    expect(effect.dispose).toBeNull();
  });

  it('passes dispose={null} to no <primitive> in the app', () => {
    const offenders = [...tsxFiles(join(ROOT, 'components')), ...tsxFiles(join(ROOT, 'app'))].flatMap((file) =>
      (readFileSync(file, 'utf8').match(/<primitive\b[^>]*>/g) ?? [])
        .filter((tag) => /\bdispose=\{\s*null\s*\}/.test(tag))
        .map((tag) => `${relative(ROOT, file)}: ${tag}`),
    );
    expect(offenders).toEqual([]);
  });

  it("keeps the drink effect's own cleanup, which disposes of it when the floor closes", () => {
    const slosh = readFileSync(join(ROOT, 'components/casinoFloor/Slosh.tsx'), 'utf8');
    expect(slosh).toContain('useEffect(() => () => effect.dispose(), [effect]);');
    expect(slosh).toMatch(/<primitive object=\{effect\} \/>/);
  });
});
