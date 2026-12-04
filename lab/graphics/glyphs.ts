import type { Drawing, Ink } from './drawing.ts';

export const glyphs: Readonly<Record<string, string>> = {
  '0': '111101101101111', '1': '010110010010111', '2': '111001111100111',
  '3': '111001111001111', '4': '101101111001001', '5': '111100111001111',
  '6': '111100111101111', '7': '111001010010010', '8': '111101111101111',
  '9': '111101111001111', '—': '000000111000000', '.': '000000000000010',
  '-': '000000111000000', '#': '101111101111101',
  A: '010101111101101', B: '110101110101110', C: '111100100100111',
  D: '110101101101110', E: '111100110100111', F: '111100110100100',
  G: '111100101101111',
};

export function pixelText(drawing: Drawing, text: string, x: number, y: number, scale: number, ink: Ink): void {
  for (const [index, letter] of [...text].entries()) {
    const glyph = glyphs[letter];
    if (!glyph) continue;
    for (let pixel = 0; pixel < glyph.length; pixel++) {
      if (glyph[pixel] === '1') {
        drawing.rect(Math.round(x) + (index * 4 + pixel % 3) * scale, Math.round(y) + Math.floor(pixel / 3) * scale,
          scale, scale, ink);
      }
    }
  }
}
