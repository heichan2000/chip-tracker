import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Rule 6 for the laptop stylesheets: values come from tokens.css; px only for hairline borders and offsets. */
const root = join(__dirname, '..');
const tokens = readFileSync(join(root, 'ui/tokens.css'), 'utf8');
const sheets = [...readdirSync(__dirname).filter((f) => f.endsWith('.css')).map((f) => join(__dirname, f)), join(root, 'screens/who.css')];

describe('laptop stylesheets use the design tokens', () => {
  for (const file of sheets) {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    it(`${file.slice(root.length + 1)}: no colour literals, only known tokens, px only for hairlines`, () => {
      expect(css.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g)).toBeNull();
      const unknown = [...css.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]!).filter((v) => !tokens.includes(`${v}:`));
      expect(unknown).toEqual([]);
      const px = [...css.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
      expect(px.filter((n) => Math.abs(n) > 3)).toEqual([]);
    });
  }
});
