import { BIOMES, BIOME_ORDER, CELL_SIZE, GRID_COLS, GRID_ROWS, WORLD_HEIGHT, WORLD_SEED, WORLD_WIDTH } from './config';
import { clamp, fbm } from './random';
import type { SeededRandom } from './random';
import type { BiomeId } from './types';

export interface Vec2 {
  x: number;
  y: number;
}

interface WaterBody {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  phase: number;
}

export const COAST_CENTER = { x: 1000, y: 695 };
export const COAST_RADII = { x: 812, y: 538 };

export const WATER_BODIES: readonly WaterBody[] = [
  { cx: 648, cy: 468, rx: 174, ry: 112, phase: 1.3 },
  { cx: 1462, cy: 962, rx: 92, ry: 64, phase: 4.1 },
] as const;

export function coastFactor(angle: number): number {
  return (
    1 +
    Math.sin(angle * 3 + 0.85) * 0.052 +
    Math.sin(angle * 5 + 2.35) * 0.028 +
    Math.sin(angle * 8 + 4.15) * 0.014 +
    Math.sin(angle * 13 + 0.4) * 0.006
  );
}

function waterFactor(angle: number, phase: number): number {
  return (
    1 +
    Math.sin(angle * 3 + phase) * 0.11 +
    Math.sin(angle * 5 + phase * 1.7) * 0.055 +
    Math.sin(angle * 7 + phase * 0.4) * 0.025
  );
}

export function normalizeCoast(x: number, y: number): { r: number; angle: number; factor: number } {
  const dx = (x - COAST_CENTER.x) / COAST_RADII.x;
  const dy = (y - COAST_CENTER.y) / COAST_RADII.y;
  const angle = Math.atan2(dy, dx);
  const r = Math.sqrt(dx * dx + dy * dy);
  return { r, angle, factor: coastFactor(angle) };
}

export function isInsideCoast(x: number, y: number, inset = 0): boolean {
  const { r, factor } = normalizeCoast(x, y);
  return r < factor * (1 - inset);
}

export function isInsideWaterBody(x: number, y: number, bodyIndex: number, margin = 0): boolean {
  const body = WATER_BODIES[bodyIndex];
  if (!body) return false;
  const dx = (x - body.cx) / (body.rx - margin);
  const dy = (y - body.cy) / (body.ry - margin);
  const angle = Math.atan2(dy, dx);
  const r = Math.sqrt(dx * dx + dy * dy);
  return r < waterFactor(angle, body.phase);
}

export function isLakeWaterAt(x: number, y: number, margin = 0): boolean {
  for (let i = 0; i < WATER_BODIES.length; i += 1) {
    if (isInsideWaterBody(x, y, i, margin)) return true;
  }
  return false;
}

export function isWaterAt(x: number, y: number, margin = 0): boolean {
  if (!isInsideCoast(x, y)) return true;
  return isLakeWaterAt(x, y, margin);
}

export function coastlinePoints(inset = 0, count = 260): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    const factor = coastFactor(angle) * (1 - inset);
    points.push({
      x: COAST_CENTER.x + Math.cos(angle) * COAST_RADII.x * factor,
      y: COAST_CENTER.y + Math.sin(angle) * COAST_RADII.y * factor,
    });
  }
  return points;
}

export function waterBodyPoints(index: number, margin = 0, count = 88): Vec2[] {
  const body = WATER_BODIES[index];
  if (!body) return [];
  const points: Vec2[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    const factor = waterFactor(angle, body.phase);
    points.push({
      x: body.cx + Math.cos(angle) * Math.max(12, body.rx - margin) * factor,
      y: body.cy + Math.sin(angle) * Math.max(9, body.ry - margin) * factor,
    });
  }
  return points;
}

function ellipseGaussian(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return Math.exp(-(dx * dx + dy * dy) * 1.8);
}

function computeElevation(x: number, y: number): number {
  const { r, factor } = normalizeCoast(x, y);
  const shoreDistance = (factor - r) * Math.min(COAST_RADII.x, COAST_RADII.y);
  if (shoreDistance <= 0) return 0;
  const n = fbm(x / 250, y / 250, WORLD_SEED + 21, 3);
  const hill =
    ellipseGaussian(x, y, 1425, 555, 430, 330) * 0.3 +
    ellipseGaussian(x, y, 840, 980, 300, 240) * 0.1 +
    ellipseGaussian(x, y, 500, 420, 250, 190) * 0.06;
  return clamp(0.12 + shoreDistance / 480 + n * 0.13 + hill, 0.08, 1);
}

function computeBaseMoisture(x: number, y: number, elevation: number): number {
  let moisture = 0.37 + fbm(x / 230, y / 210, WORLD_SEED + 53, 3) * 0.17;
  for (const body of WATER_BODIES) {
    const dx = (x - body.cx) / (body.rx * 1.9);
    const dy = (y - body.cy) / (body.ry * 1.9);
    const proximity = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy));
    moisture += proximity * 0.14;
  }
  moisture += clamp((elevation - 0.3) * 0.08, -0.04, 0.05);
  return clamp(moisture, 0.2, 0.9);
}

function computeBaseFertility(x: number, y: number, elevation: number): number {
  const n = fbm(x / 180, y / 150, WORLD_SEED + 97, 4);
  return clamp(0.4 + n * 0.28 + elevation * 0.08, 0.26, 0.92);
}

/**
 * Smooth macro-height used for biome classification.
 * `elevation` is intentionally left untouched because flood behaviour and old
 * saves depend on it; this field only shapes habitats, cliffs and landslide risk.
 */
function computeHeight(x: number, y: number): number {
  const { r, factor } = normalizeCoast(x, y);
  const shoreDistance = (factor - r) * Math.min(COAST_RADII.x, COAST_RADII.y);
  if (shoreDistance <= 0) return 0;
  const broad = fbm(x / 430, y / 390, WORLD_SEED + 21, 3);
  const ridge = ellipseGaussian(x, y, 1425, 555, 440, 340);
  const knoll = ellipseGaussian(x, y, 840, 980, 300, 240);
  const raw = 0.1 + Math.min(shoreDistance, 340) / 700 + broad * 0.17 + ridge * 0.5 + knoll * 0.14;
  return clamp(raw / 1.25, 0.02, 1);
}

/** Shore distance in world units; 0 at the waterline. */
function shoreDistanceAt(x: number, y: number): number {
  const { r, factor } = normalizeCoast(x, y);
  const coast = Math.max(0, (factor - r) * Math.min(COAST_RADII.x, COAST_RADII.y));
  let lake = Infinity;
  for (const body of WATER_BODIES) {
    const dx = (x - body.cx) / body.rx;
    const dy = (y - body.cy) / body.ry;
    lake = Math.min(lake, Math.abs(Math.sqrt(dx * dx + dy * dy) - 1) * Math.min(body.rx, body.ry));
  }
  return Math.min(coast, lake);
}

export class IslandWorld {
  readonly width = WORLD_WIDTH;
  readonly height = WORLD_HEIGHT;
  readonly cellSize = CELL_SIZE;
  readonly cols = GRID_COLS;
  readonly rows = GRID_ROWS;
  readonly elevation: Float32Array;
  readonly baseMoisture: Float32Array;
  readonly baseFertility: Float32Array;
  readonly land: Uint8Array;
  readonly plantable: Uint8Array;
  readonly water: Uint8Array;
  readonly slope: Float32Array;
  readonly shoreDistance: Float32Array;
  readonly biome: Uint8Array;
  /** Smooth macro-height used for habitats, cliffs and landslides. */
  readonly terrainHeight: Float32Array;

  constructor() {
    const count = this.cols * this.rows;
    this.elevation = new Float32Array(count);
    this.baseMoisture = new Float32Array(count);
    this.baseFertility = new Float32Array(count);
    this.land = new Uint8Array(count);
    this.plantable = new Uint8Array(count);
    this.water = new Uint8Array(count);
    this.slope = new Float32Array(count);
    this.shoreDistance = new Float32Array(count);
    this.biome = new Uint8Array(count);
    this.terrainHeight = new Float32Array(count);

    for (let iy = 0; iy < this.rows; iy += 1) {
      for (let ix = 0; ix < this.cols; ix += 1) {
        const index = iy * this.cols + ix;
        const x = ix * this.cellSize + this.cellSize / 2;
        const y = iy * this.cellSize + this.cellSize / 2;
        const land = isInsideCoast(x, y, 0.004);
        const water = !land || isWaterAt(x, y, 10);
        const elev = water ? 0 : computeElevation(x, y);
        this.land[index] = land ? 1 : 0;
        this.water[index] = water ? 1 : 0;
        this.elevation[index] = elev;
        this.terrainHeight[index] = water ? 0 : computeHeight(x, y);
        this.baseMoisture[index] = water ? 1 : computeBaseMoisture(x, y, elev);
        this.baseFertility[index] = water ? 0 : computeBaseFertility(x, y, elev);
        this.shoreDistance[index] = shoreDistanceAt(x, y);
        this.plantable[index] = !water && isInsideCoast(x, y, 0.035) ? 1 : 0;
      }
    }

    this.computeSlopes();
    this.classifyBiomes();

    for (let index = 0; index < count; index += 1) {
      const biome = this.biomeIdAtIndex(index);
      if (biome === 'cliff' || biome === 'mountain' || biome === 'lake') this.plantable[index] = 0;
    }
  }

  private computeSlopes(): void {
    for (let iy = 0; iy < this.rows; iy += 1) {
      for (let ix = 0; ix < this.cols; ix += 1) {
        const index = iy * this.cols + ix;
        const level = this.terrainHeight[index] ?? 0;
        let steepest = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = ix + dx;
            const ny = iy + dy;
            if (nx < 0 || ny < 0 || nx >= this.cols || ny >= this.rows) continue;
            const neighbour = this.terrainHeight[ny * this.cols + nx] ?? 0;
            steepest = Math.max(steepest, Math.abs(level - neighbour));
          }
        }
        this.slope[index] = steepest;
      }
    }
  }

  private classifyBiomes(): void {
    for (let iy = 0; iy < this.rows; iy += 1) {
      for (let ix = 0; ix < this.cols; ix += 1) {
        const index = iy * this.cols + ix;
        const x = ix * this.cellSize + this.cellSize / 2;
        const y = iy * this.cellSize + this.cellSize / 2;
        if (this.water[index] === 1) {
          this.biome[index] = BIOME_ORDER.indexOf('lake');
          continue;
        }
        const height = this.terrainHeight[index] ?? 0;
        const slope = this.slope[index] ?? 0;
        const moisture = this.baseMoisture[index] ?? 0.4;
        const shore = this.shoreDistance[index] ?? 0;
        const patch = fbm(x / 310, y / 290, WORLD_SEED + 411, 3);
        const dryPatch = fbm(x / 260, y / 240, WORLD_SEED + 733, 2);

        let biome: BiomeId = 'meadow';
        if (slope > 0.052 && height > 0.4) biome = 'cliff';
        else if (height > 0.66) biome = 'mountain';
        else if (shore < 46 && height < 0.44) biome = 'beach';
        else if (shore < 92 && height < 0.52) biome = 'coast';
        else if (moisture < 0.486 && dryPatch > 0.42) biome = 'savanna';
        else if (moisture > 0.498 && patch > 0.45) biome = 'forest';
        else if (moisture > 0.525 && patch > 0.5) biome = 'forest';

        this.biome[index] = BIOME_ORDER.indexOf(biome);
      }
    }
  }

  biomeIdAt(x: number, y: number): BiomeId {
    const ix = clamp(Math.floor(x / this.cellSize), 0, this.cols - 1);
    const iy = clamp(Math.floor(y / this.cellSize), 0, this.rows - 1);
    return BIOME_ORDER[this.biome[iy * this.cols + ix] ?? 0] ?? 'meadow';
  }

  biomeIdAtIndex(index: number): BiomeId {
    return BIOME_ORDER[this.biome[index] ?? 0] ?? 'meadow';
  }

  biomeConfigAt(x: number, y: number) {
    return BIOMES[this.biomeIdAt(x, y)];
  }

  cellIndexAt(x: number, y: number): number {
    const ix = clamp(Math.floor(x / this.cellSize), 0, this.cols - 1);
    const iy = clamp(Math.floor(y / this.cellSize), 0, this.rows - 1);
    return iy * this.cols + ix;
  }

  cellCenter(index: number): Vec2 {
    const ix = index % this.cols;
    const iy = Math.floor(index / this.cols);
    return {
      x: ix * this.cellSize + this.cellSize / 2,
      y: iy * this.cellSize + this.cellSize / 2,
    };
  }

  elevationAt(x: number, y: number): number {
    return this.elevation[this.cellIndexAt(x, y)] ?? 0;
  }

  slopeAt(x: number, y: number): number {
    return this.slope[this.cellIndexAt(x, y)] ?? 0;
  }

  isLandAt(x: number, y: number, margin = 0): boolean {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    return isInsideCoast(x, y, margin) && !isWaterAt(x, y, 2);
  }

  isCliffAt(x: number, y: number): boolean {
    return this.biomeIdAt(x, y) === 'cliff';
  }

  isWalkable(x: number, y: number): boolean {
    return this.isLandAt(x, y, 0.006) && !this.isCliffAt(x, y);
  }

  /** Movement rule for one animal type. Fliers ignore ground obstacles, swimmers use lakes. */
  isWalkableFor(x: number, y: number, flight = false, swim = false): boolean {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    if (flight) return isInsideCoast(x, y, -0.02);
    if (this.isLandAt(x, y, 0.006) && !this.isCliffAt(x, y)) return true;
    if (swim && isInsideCoast(x, y, 0.004) && isLakeWaterAt(x, y, 0)) return true;
    return false;
  }

  isPlantableAt(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    return !isWaterAt(x, y, 8) && isInsideCoast(x, y, 0.035) && !this.isCliffAt(x, y);
  }

  isCellPlantable(index: number): boolean {
    return this.plantable[index] === 1;
  }

  randomPlantablePoint(rng: SeededRandom, predicate?: (x: number, y: number, elevation: number) => boolean): Vec2 | null {
    for (let attempt = 0; attempt < 220; attempt += 1) {
      const x = rng.range(180, this.width - 180);
      const y = rng.range(150, this.height - 150);
      if (!this.isPlantableAt(x, y)) continue;
      const elevation = this.elevationAt(x, y);
      if (predicate && !predicate(x, y, elevation)) continue;
      return { x, y };
    }
    return null;
  }

  randomLandPoint(rng: SeededRandom, predicate?: (x: number, y: number, elevation: number) => boolean): Vec2 | null {
    for (let attempt = 0; attempt < 220; attempt += 1) {
      const x = rng.range(170, this.width - 170);
      const y = rng.range(140, this.height - 140);
      if (!this.isWalkable(x, y)) continue;
      const elevation = this.elevationAt(x, y);
      if (predicate && !predicate(x, y, elevation)) continue;
      return { x, y };
    }
    return null;
  }

  /** Find a point in one of the given biomes (falls back to any walkable land). */
  randomPointInBiomes(
    rng: SeededRandom,
    biomes: readonly BiomeId[],
    predicate?: (x: number, y: number, biome: BiomeId) => boolean,
  ): Vec2 | null {
    const wanted = new Set(biomes);
    for (let attempt = 0; attempt < 320; attempt += 1) {
      const x = rng.range(150, this.width - 150);
      const y = rng.range(120, this.height - 120);
      if (!this.isWalkable(x, y)) continue;
      const biome = this.biomeIdAt(x, y);
      if (!wanted.has(biome)) continue;
      if (predicate && !predicate(x, y, biome)) continue;
      return { x, y };
    }
    return null;
  }

  randomPointNearWater(rng: SeededRandom, maxDistance = 80): Vec2 | null {
    for (let attempt = 0; attempt < 260; attempt += 1) {
      const x = rng.range(150, this.width - 150);
      const y = rng.range(120, this.height - 120);
      if (!this.isWalkable(x, y)) continue;
      if (this.nearestWaterDistanceApprox(x, y) > maxDistance) continue;
      return { x, y };
    }
    return null;
  }

  nearestLandDirection(x: number, y: number): number {
    const { angle } = normalizeCoast(x, y);
    return angle + Math.PI;
  }

  nearestWaterDistanceApprox(x: number, y: number): number {
    let best = Infinity;
    for (let i = 0; i < WATER_BODIES.length; i += 1) {
      const body = WATER_BODIES[i];
      if (!body) continue;
      const dx = (x - body.cx) / body.rx;
      const dy = (y - body.cy) / body.ry;
      best = Math.min(best, Math.abs(Math.sqrt(dx * dx + dy * dy) - 1) * Math.min(body.rx, body.ry));
    }
    const { r, factor } = normalizeCoast(x, y);
    const shore = Math.abs(factor - r) * Math.min(COAST_RADII.x, COAST_RADII.y);
    return Math.min(best, shore);
  }

  /** True when the point is lake (fresh) water rather than the ocean. */
  isLakeAt(x: number, y: number): boolean {
    return isInsideCoast(x, y, 0.004) && isLakeWaterAt(x, y, 0);
  }
}
