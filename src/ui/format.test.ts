import { describe, expect, it } from 'vitest';
import { formatNum, formatRemoval, formatUm, keypadInput, parseNum } from './format';

describe('formatRemoval', () => {
  it('shows material removed with a minus and a gain with a plus, never two signs', () => {
    expect(formatRemoval(26)).toBe('−26.0');
    expect(formatRemoval(-244.3)).toBe('+244.3');
    expect(formatRemoval(0)).toBe('0.0');
    expect(formatRemoval(-0.01)).toBe('0.0');
    expect(formatRemoval(null)).toBe('—');
  });
});

describe('formatNum', () => {
  it('renders missing values as an em dash, never a default', () => {
    expect(formatNum(null, 1)).toBe('—');
    expect(formatNum(undefined, 1)).toBe('—');
    expect(formatNum(Number.NaN, 1)).toBe('—');
  });
  it('rounds to the given decimals', () => {
    expect(formatNum(41.84, 1)).toBe('41.8');
    expect(formatNum(41.85, 1)).toBe('41.9');
    expect(formatNum(3, 0)).toBe('3');
    expect(formatNum(0, 1)).toBe('0.0');
  });
  it('never shows a negative zero', () => {
    expect(formatNum(-0.01, 1)).toBe('0.0');
  });
  it('formats µm readings with one decimal', () => {
    expect(formatUm(152.4)).toBe('152.4');
    expect(formatUm(30)).toBe('30.0');
    expect(formatUm(null)).toBe('—');
  });
});

describe('parseNum', () => {
  it('parses decimals and treats blank as null', () => {
    expect(parseNum('41.8')).toBe(41.8);
    expect(parseNum('  ')).toBeNull();
    expect(parseNum('4,5')).toBe(4.5);
    expect(parseNum('abc')).toBeNull();
    expect(parseNum('12.')).toBe(12);
  });
});

describe('keypadInput', () => {
  it('appends digits and one decimal point', () => {
    expect(keypadInput('', '4')).toBe('4');
    expect(keypadInput('4', '.')).toBe('4.');
    expect(keypadInput('4.', '.')).toBe('4.');
    expect(keypadInput('4.', '2')).toBe('4.2');
  });
  it('limits decimals (one for µm by default)', () => {
    expect(keypadInput('4.2', '5')).toBe('4.2');
    expect(keypadInput('4.2', '5', { decimals: 2 })).toBe('4.25');
    expect(keypadInput('4', '.', { decimals: 0 })).toBe('4');
  });
  it('starts a bare point as 0.', () => {
    expect(keypadInput('', '.')).toBe('0.');
  });
  it('drops a leading zero before a digit', () => {
    expect(keypadInput('0', '7')).toBe('7');
  });
  it('deletes the last character', () => {
    expect(keypadInput('41.8', 'del')).toBe('41.');
    expect(keypadInput('', 'del')).toBe('');
  });
  it('caps the length', () => {
    expect(keypadInput('1234.5', '6')).toBe('1234.5');
    expect(keypadInput('123456', '7')).toBe('123456');
  });
});
