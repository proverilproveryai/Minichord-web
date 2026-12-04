import { atlas } from './atlas.ts';
import { score } from './score.ts';
import { raster } from './raster.ts';
import type { SceneId } from './types.ts';

export const scenes = { atlas, score, raster };

export function isSceneId(value: string | null | undefined): value is SceneId {
  return value === 'atlas' || value === 'score' || value === 'raster';
}
