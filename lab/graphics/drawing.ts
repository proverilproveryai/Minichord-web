export const palette = ['#000000', '#002fa7', '#f5f1e8'] as const;
export type Ink = 0 | 1 | 2;
type Shape = 0 | 1 | 2;
type Point = readonly [number, number];

export interface Drawing {
  rect(x: number, y: number, width: number, height: number, ink: Ink, fill?: number): void;
  disk(x: number, y: number, radius: number, ink: Ink, fill?: number): void;
  ring(x: number, y: number, radius: number, ink: Ink, fill?: number): void;
  line(x: number, y: number, toX: number, toY: number, width: number, ink: Ink, fill?: number): void;
}

export type Primitive = { corners: readonly [Point, Point, Point, Point]; ink: Ink; shape: Shape; fill: number };

export function createDrawing(emit: (primitive: Primitive) => void): Drawing {
  function box(x: number, y: number, w: number, h: number, ink: Ink, shape: Shape, fill: number): void {
    if (w <= 0 || h <= 0 || fill <= 0) return;
    emit({ corners: [[x, y], [x + w, y], [x, y + h], [x + w, y + h]], ink, shape, fill });
  }
  return {
    rect: (x, y, w, h, ink, fill = 1) => box(x, y, w, h, ink, 0, fill),
    disk: (x, y, r, ink, fill = 1) => box(x - r, y - r, 2 * r, 2 * r, ink, 1, fill),
    ring: (x, y, r, ink, fill = 1) => box(x - r, y - r, 2 * r, 2 * r, ink, 2, fill),
    line(x, y, toX, toY, width, ink, fill = 1) {
      const length = Math.hypot(toX - x, toY - y);
      if (!length || width <= 0 || fill <= 0) return;
      const dx = (y - toY) * width / (2 * length);
      const dy = (toX - x) * width / (2 * length);
      emit({ corners: [[x + dx, y + dy], [toX + dx, toY + dy], [x - dx, y - dy], [toX - dx, toY - dy]],
        ink, shape: 0, fill });
    },
  };
}
