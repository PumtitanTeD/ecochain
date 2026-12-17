import { BIOMES } from '../game/config';
import { SeededRandom } from '../game/random';
import { WATER_BODIES, coastlinePoints, waterBodyPoints } from '../game/world';
import type { IslandWorld, Vec2 } from '../game/world';
import type { BiomeId } from '../game/types';

export function traceSmoothPath(ctx: CanvasRenderingContext2D, points: Vec2[], close = true): void {
  if (points.length === 0) return;
  ctx.beginPath();
  const first = points[0] as Vec2;
  const last = points[points.length - 1] as Vec2;
  ctx.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i] as Vec2;
    const next = points[(i + 1) % points.length] as Vec2;
    ctx.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2);
  }
  if (close) ctx.closePath();
}

function drawRock(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, rotation: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.fillStyle = 'rgba(40, 68, 54, 0.17)';
  ctx.beginPath();
  ctx.ellipse(4, size * 0.52, size * 1.1, size * 0.4, 0, 0, Math.PI * 2);
  ctx.fill();
  const gradient = ctx.createLinearGradient(-size, -size, size, size);
  gradient.addColorStop(0, '#c3c9b5');
  gradient.addColorStop(0.55, '#95a18f');
  gradient.addColorStop(1, '#6d7d70');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(-size * 0.9, size * 0.32);
  ctx.quadraticCurveTo(-size * 0.7, -size * 0.7, 0, -size * 0.8);
  ctx.quadraticCurveTo(size * 0.85, -size * 0.5, size, size * 0.15);
  ctx.quadraticCurveTo(size * 0.56, size * 0.65, -size * 0.2, size * 0.55);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = Math.max(1, size * 0.08);
  ctx.beginPath();
  ctx.moveTo(-size * 0.35, -size * 0.35);
  ctx.quadraticCurveTo(size * 0.1, -size * 0.6, size * 0.4, -size * 0.18);
  ctx.stroke();
  ctx.restore();
}

function drawFlower(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string): void {
  ctx.fillStyle = 'rgba(49, 105, 62, 0.45)';
  ctx.fillRect(x - 0.7, y, 1.4, size * 2.3);
  ctx.fillStyle = color;
  for (let i = 0; i < 5; i += 1) {
    const angle = (i / 5) * Math.PI * 2;
    ctx.beginPath();
    ctx.ellipse(x + Math.cos(angle) * size, y + Math.sin(angle) * size * 0.72, size * 0.8, size * 0.55, angle, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#f7ca57';
  ctx.beginPath();
  ctx.arc(x, y, size * 0.48, 0, Math.PI * 2);
  ctx.fill();
}

function drawLily(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, flower: boolean): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(size * 0.1);
  ctx.fillStyle = 'rgba(22, 83, 77, 0.18)';
  ctx.beginPath();
  ctx.ellipse(2, 3, size * 1.1, size * 0.72, 0, 0, Math.PI * 2);
  ctx.fill();
  const gradient = ctx.createLinearGradient(-size, -size, size, size);
  gradient.addColorStop(0, '#75c768');
  gradient.addColorStop(1, '#3d9a58');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, size, 0.25, Math.PI * 2 - 0.15);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(226, 255, 190, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(size * 0.7, -size * 0.3);
  ctx.stroke();
  if (flower) {
    ctx.fillStyle = '#f7b2c4';
    for (let i = 0; i < 6; i += 1) {
      const angle = (i / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.ellipse(Math.cos(angle) * 4, Math.sin(angle) * 4, 3.5, 2.1, angle, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ffe28f';
    ctx.beginPath();
    ctx.arc(0, 0, 2.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawReeds(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, rng: SeededRandom): void {
  ctx.strokeStyle = 'rgba(74, 122, 71, 0.75)';
  for (let i = 0; i < 5; i += 1) {
    const h = size * rng.range(0.5, 1.2);
    const sway = rng.range(-4, 4);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x + rng.range(-size * 0.4, size * 0.4), y);
    ctx.quadraticCurveTo(x + sway, y - h * 0.55, x + sway + rng.range(-3, 3), y - h);
    ctx.stroke();
    if (rng.chance(0.35)) {
      ctx.fillStyle = '#a3764f';
      ctx.beginPath();
      ctx.ellipse(x + sway, y - h, 1.7, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// ── Biome painting helpers ───────────────────────────────────────────

/**
 * Per-biome tint strength for the soft biome floor. The terrain canvas is
 * baked exactly once, so this is deliberately an organic multi-pass wash:
 * a per-cell pass for the shape of the biome, a patch pass for macro variation
 * and a detail pass for the material (grass tufts, leaf litter, rock, snow).
 */
const BIOME_WASH_ALPHA: Partial<Record<BiomeId, number>> = {
  savanna: 0.2,
  forest: 0.18,
  mountain: 0.42,
  cliff: 0.36,
  coast: 0.075,
  beach: 0.11,
};

function heightAt(world: IslandWorld, ix: number, iy: number): number {
  if (ix < 0 || iy < 0 || ix >= world.cols || iy >= world.rows) return 0;
  return world.terrainHeight[iy * world.cols + ix] ?? 0;
}

function slopeAngleAt(world: IslandWorld, ix: number, iy: number): number {
  const gx = heightAt(world, ix + 1, iy) - heightAt(world, ix - 1, iy);
  const gy = heightAt(world, ix, iy + 1) - heightAt(world, ix, iy - 1);
  if (gx === 0 && gy === 0) return 0;
  return Math.atan2(gy, gx);
}

/** Soft, jittered per-cell wash so biome borders read as organic, not tiled. */
function paintBiomeFloor(ctx: CanvasRenderingContext2D, world: IslandWorld, rng: SeededRandom): void {
  const cell = world.cellSize;
  for (let iy = 0; iy < world.rows; iy += 1) {
    for (let ix = 0; ix < world.cols; ix += 1) {
      const index = iy * world.cols + ix;
      const biome = world.biomeIdAtIndex(index);
      const alpha = BIOME_WASH_ALPHA[biome];
      if (!alpha) continue;
      if (rng.chance(0.16)) continue;
      ctx.globalAlpha = alpha * rng.range(0.7, 1.35);
      ctx.fillStyle = BIOMES[biome].color;
      ctx.beginPath();
      ctx.ellipse(
        ix * cell + cell / 2 + rng.range(-5, 5),
        iy * cell + cell / 2 + rng.range(-5, 5),
        rng.range(14, 23),
        rng.range(11, 19),
        rng.range(0, Math.PI),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

/** Broad macro blotches that break up the per-cell regularity. */
function paintBiomePatches(ctx: CanvasRenderingContext2D, world: IslandWorld, rng: SeededRandom): void {
  const patches: Array<{ biome: BiomeId; count: number; alpha: number }> = [
    { biome: 'savanna', count: 30, alpha: 0.07 },
    { biome: 'forest', count: 34, alpha: 0.075 },
    { biome: 'mountain', count: 24, alpha: 0.09 },
    { biome: 'coast', count: 18, alpha: 0.05 },
    { biome: 'beach', count: 16, alpha: 0.06 },
  ];
  for (const patch of patches) {
    for (let i = 0; i < patch.count; i += 1) {
      const point = world.randomPointInBiomes(rng, [patch.biome]);
      if (!point) break;
      ctx.globalAlpha = patch.alpha * rng.range(0.6, 1.5);
      ctx.fillStyle = BIOMES[patch.biome].darkColor;
      ctx.beginPath();
      ctx.ellipse(point.x, point.y, rng.range(46, 132), rng.range(28, 78), rng.range(-0.8, 0.8), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function paintSavanna(ctx: CanvasRenderingContext2D, world: IslandWorld, rng: SeededRandom): void {
  // Wide dry-grass patches.
  for (let i = 0; i < 60; i += 1) {
    const point = world.randomPointInBiomes(rng, ['savanna']);
    if (!point) break;
    ctx.globalAlpha = rng.range(0.06, 0.14);
    ctx.fillStyle = rng.chance(0.5) ? BIOMES.savanna.color : BIOMES.savanna.darkColor;
    ctx.beginPath();
    ctx.ellipse(point.x, point.y, rng.range(18, 62), rng.range(9, 30), rng.range(-0.6, 0.6), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Scattered dry tufts.
  for (let i = 0; i < 300; i += 1) {
    const point = world.randomPointInBiomes(rng, ['savanna']);
    if (!point) continue;
    const blades = rng.int(3, 6);
    const scale = rng.range(0.65, 1.5);
    ctx.strokeStyle = rng.chance(0.5) ? 'rgba(163, 139, 66, 0.5)' : 'rgba(221, 199, 122, 0.52)';
    ctx.lineWidth = rng.range(0.6, 1.3);
    for (let b = 0; b < blades; b += 1) {
      const rootX = point.x + rng.range(-4, 4);
      const height = rng.range(4, 11) * scale;
      const lean = rng.range(-5, 5) * scale;
      ctx.beginPath();
      ctx.moveTo(rootX, point.y);
      ctx.quadraticCurveTo(rootX + lean * 0.3, point.y - height * 0.6, rootX + lean, point.y - height);
      ctx.stroke();
    }
    if (rng.chance(0.14)) {
      ctx.fillStyle = 'rgba(133, 112, 57, 0.4)';
      ctx.beginPath();
      ctx.ellipse(point.x, point.y + 1, rng.range(3, 7), rng.range(1.4, 3), 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // A few dry acacia-like shrubs.
  for (let i = 0; i < 16; i += 1) {
    const point = world.randomPointInBiomes(rng, ['savanna']);
    if (!point) continue;
    const size = rng.range(7, 14);
    ctx.strokeStyle = 'rgba(108, 88, 52, 0.6)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(point.x, point.y + 2);
    ctx.lineTo(point.x + rng.range(-2, 2), point.y - size);
    ctx.stroke();
    ctx.fillStyle = 'rgba(139, 132, 68, 0.4)';
    ctx.beginPath();
    ctx.ellipse(point.x, point.y - size, size * 0.9, size * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function paintForestFloor(ctx: CanvasRenderingContext2D, world: IslandWorld, rng: SeededRandom): void {
  const leafColors = ['rgba(120, 86, 48, 0.5)', 'rgba(92, 104, 52, 0.45)', 'rgba(63, 88, 45, 0.5)', 'rgba(146, 112, 60, 0.4)'];
  for (let i = 0; i < 240; i += 1) {
    const point = world.randomPointInBiomes(rng, ['forest']);
    if (!point) continue;
    const leaves = rng.int(2, 4);
    for (let leaf = 0; leaf < leaves; leaf += 1) {
      ctx.fillStyle = rng.pick(leafColors);
      ctx.beginPath();
      ctx.ellipse(
        point.x + rng.range(-8, 8),
        point.y + rng.range(-5, 5),
        rng.range(1.2, 3.1),
        rng.range(0.6, 1.5),
        rng.range(0, Math.PI),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    if (rng.chance(0.22)) {
      ctx.strokeStyle = 'rgba(84, 65, 43, 0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const bx = point.x + rng.range(-6, 6);
      const by = point.y + rng.range(-4, 4);
      ctx.moveTo(bx - 4, by + 1);
      ctx.lineTo(bx + 4, by - 1);
      ctx.stroke();
    }
    if (rng.chance(0.12)) {
      // A small fern rosette.
      ctx.strokeStyle = 'rgba(78, 122, 58, 0.5)';
      ctx.lineWidth = 0.9;
      for (let f = 0; f < 5; f += 1) {
        const angle = (f / 5) * Math.PI * 2 + 0.4;
        ctx.beginPath();
        ctx.moveTo(point.x, point.y);
        ctx.quadraticCurveTo(
          point.x + Math.cos(angle) * 4,
          point.y - 2 + Math.sin(angle) * 3,
          point.x + Math.cos(angle) * 8,
          point.y - 4 + Math.sin(angle) * 5,
        );
        ctx.stroke();
      }
    }
  }
}

function paintMountain(ctx: CanvasRenderingContext2D, world: IslandWorld, rng: SeededRandom): void {
  const cell = world.cellSize;
  // Contour shading: darker under the steep faces, lighter on the rises.
  for (let iy = 0; iy < world.rows; iy += 1) {
    for (let ix = 0; ix < world.cols; ix += 1) {
      const index = iy * world.cols + ix;
      if (world.biomeIdAtIndex(index) !== 'mountain') continue;
      const slope = world.slope[index] ?? 0;
      const height = world.terrainHeight[index] ?? 0;
      const angle = slopeAngleAt(world, ix, iy);
      const x = ix * cell + cell / 2;
      const y = iy * cell + cell / 2;
      const shade = Math.min(0.42, 0.08 + slope * 2.2);
      ctx.globalAlpha = shade;
      ctx.fillStyle = height > 0.76 ? BIOMES.mountain.color : BIOMES.mountain.darkColor;
      ctx.beginPath();
      ctx.ellipse(x, y, rng.range(13, 19), rng.range(8, 13), angle, 0, Math.PI * 2);
      ctx.fill();
      if (slope > 0.08 && rng.chance(0.5)) {
        ctx.globalAlpha = Math.min(0.4, slope * 2.4);
        ctx.strokeStyle = 'rgba(58, 68, 62, 0.7)';
        ctx.lineWidth = 1.1;
        const length = rng.range(7, 13);
        ctx.beginPath();
        ctx.moveTo(x - Math.cos(angle) * length, y - Math.sin(angle) * length * 0.8);
        ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length * 0.8);
        ctx.stroke();
      }
    }
  }
  ctx.globalAlpha = 1;
  // Bedrock plates.
  for (let i = 0; i < 90; i += 1) {
    const point = world.randomPointInBiomes(rng, ['mountain']);
    if (!point) continue;
    const size = rng.range(5, 15);
    const angle = rng.range(0, Math.PI);
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.rotate(angle);
    ctx.fillStyle = `rgba(112, 120, 112, ${rng.range(0.12, 0.24)})`;
    ctx.beginPath();
    ctx.moveTo(-size, size * 0.3);
    ctx.lineTo(-size * 0.4, -size * 0.6);
    ctx.lineTo(size * 0.6, -size * 0.35);
    ctx.lineTo(size, size * 0.25);
    ctx.lineTo(0, size * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = `rgba(210, 216, 205, ${rng.range(0.1, 0.22)})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-size * 0.4, -size * 0.6);
    ctx.lineTo(size * 0.6, -size * 0.35);
    ctx.stroke();
    ctx.restore();
  }
  // Stone rubble.
  for (let i = 0; i < 180; i += 1) {
    const point = world.randomPointInBiomes(rng, ['mountain']);
    if (!point) continue;
    const stones = rng.int(2, 4);
    for (let s = 0; s < stones; s += 1) {
      const size = rng.range(0.7, 2.4);
      const sx = point.x + rng.range(-10, 10);
      const sy = point.y + rng.range(-7, 7);
      ctx.fillStyle = 'rgba(95, 104, 98, 0.36)';
      ctx.beginPath();
      ctx.ellipse(sx, sy + 0.6, size, size * 0.7, rng.range(0, 3), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(206, 212, 203, 0.34)';
      ctx.beginPath();
      ctx.ellipse(sx - size * 0.2, sy - size * 0.3, size * 0.55, size * 0.35, rng.range(0, 3), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Snow and bright stone on the high ground.
  for (let i = 0; i < 260; i += 1) {
    const point = world.randomPointInBiomes(rng, ['mountain'], (x, y) => {
      const h = world.terrainHeight[world.cellIndexAt(x, y)] ?? 0;
      return h > 0.74;
    });
    if (!point) continue;
    ctx.fillStyle = rng.chance(0.55) ? 'rgba(247, 251, 250, 0.44)' : 'rgba(225, 238, 238, 0.3)';
    ctx.beginPath();
    ctx.ellipse(point.x, point.y, rng.range(2, 7), rng.range(1, 3), rng.range(-0.7, 0.7), 0, Math.PI * 2);
    ctx.fill();
    if (rng.chance(0.4)) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(point.x - rng.range(2, 6), point.y + 1.5);
      ctx.lineTo(point.x + rng.range(2, 6), point.y - 1.5);
      ctx.stroke();
    }
  }
}

/**
 * Cliff cells are thin ribbons on the steepest ground. They are painted from
 * the biome grid (not random sampling, since cliffs are not walkable) so the
 * crag ridges sit exactly where the player sees the impassable wall.
 *
 * Three irregular passes keep the ribbon from reading as a repeated stamp:
 * a soft rock wash, scattered boulders with drop shadows, and broken crevice
 * lines that follow the local slope.
 */
function paintCliffs(ctx: CanvasRenderingContext2D, world: IslandWorld, rng: SeededRandom): void {
  const cell = world.cellSize;
  // Soft rock base so the band reads as one landform rather than separate tiles.
  ctx.save();
  for (let iy = 0; iy < world.rows; iy += 1) {
    for (let ix = 0; ix < world.cols; ix += 1) {
      if (world.biomeIdAtIndex(iy * world.cols + ix) !== 'cliff') continue;
      const x = ix * cell + cell / 2 + rng.range(-6, 6);
      const y = iy * cell + cell / 2 + rng.range(-5, 5);
      ctx.globalAlpha = rng.range(0.1, 0.24);
      ctx.fillStyle = BIOMES.cliff.darkColor;
      ctx.beginPath();
      ctx.ellipse(x, y, rng.range(15, 25), rng.range(10, 19), rng.range(0, Math.PI), 0, Math.PI * 2);
      ctx.fill();
      if (rng.chance(0.5)) {
        ctx.globalAlpha = rng.range(0.06, 0.14);
        ctx.fillStyle = 'rgba(28, 36, 32, 0.9)';
        ctx.beginPath();
        ctx.ellipse(x + rng.range(-4, 4), y + rng.range(6, 12), rng.range(12, 20), rng.range(5, 9), 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;

  for (let iy = 0; iy < world.rows; iy += 1) {
    for (let ix = 0; ix < world.cols; ix += 1) {
      const index = iy * world.cols + ix;
      if (world.biomeIdAtIndex(index) !== 'cliff') continue;
      const x = ix * cell + cell / 2;
      const y = iy * cell + cell / 2;
      const angle = slopeAngleAt(world, ix, iy);
      const strength = Math.min(1, (world.slope[index] ?? 0) * 9 + 0.35);
      if (rng.chance(0.22)) continue;
      // A broken, sunlit crag plate.
      if (rng.chance(0.42)) {
        const size = rng.range(5, 11);
        ctx.save();
        ctx.translate(x + rng.range(-8, 8), y + rng.range(-7, 7));
        ctx.rotate(angle + rng.range(-0.9, 0.9));
        ctx.fillStyle = `rgba(186, 194, 181, ${0.14 + strength * 0.2})`;
        ctx.beginPath();
        ctx.moveTo(-size, size * 0.35);
        ctx.lineTo(-size * 0.35, -size * 0.75);
        ctx.lineTo(size * 0.6, -size * 0.4);
        ctx.lineTo(size, size * 0.3);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = `rgba(52, 62, 56, ${0.2 + strength * 0.24})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-size, size * 0.35);
        ctx.lineTo(-size * 0.2, size * 0.05);
        ctx.lineTo(size, size * 0.3);
        ctx.stroke();
        ctx.restore();
      }
      // Crevice line following the fall line.
      if (rng.chance(0.4)) {
        const length = rng.range(9, 21);
        const dirX = Math.cos(angle);
        const dirY = Math.sin(angle);
        ctx.strokeStyle = `rgba(33, 43, 39, ${0.24 + strength * 0.3})`;
        ctx.lineWidth = rng.range(1, 2.4);
        ctx.beginPath();
        ctx.moveTo(x - dirX * length * 0.5, y - dirY * length * 0.5);
        ctx.quadraticCurveTo(
          x + dirX * length * 0.1 - dirY * 2.5,
          y + dirY * length * 0.1 + dirX * 2.5,
          x + dirX * length * 0.5 + rng.range(-3, 3),
          y + dirY * length * 0.5 + rng.range(-3, 3),
        );
        ctx.stroke();
      }
      // Boulders tumbled along the band.
      if (rng.chance(0.72)) {
        const boulders = rng.int(1, 2);
        for (let b = 0; b < boulders; b += 1) {
          drawRock(
            ctx,
            x + rng.range(-11, 11),
            y + rng.range(-8, 9),
            rng.range(3.6, 9.5),
            rng.range(-1.4, 1.4),
          );
        }
      }
    }
  }
}

function paintBeachAndCoast(ctx: CanvasRenderingContext2D, world: IslandWorld, rng: SeededRandom): void {
  // Beach: dune ripples, shells and dry seaweed.
  for (let i = 0; i < 150; i += 1) {
    const point = world.randomPointInBiomes(rng, ['beach']);
    if (!point) continue;
    ctx.strokeStyle = 'rgba(198, 168, 116, 0.32)';
    ctx.lineWidth = 0.9;
    const arcs = rng.int(1, 3);
    for (let a = 0; a < arcs; a += 1) {
      ctx.beginPath();
      ctx.ellipse(
        point.x + rng.range(-9, 9),
        point.y + rng.range(-5, 5),
        rng.range(4, 10),
        rng.range(1.2, 3),
        rng.range(-0.5, 0.5),
        0.2,
        Math.PI * 1.5,
      );
      ctx.stroke();
    }
    if (rng.chance(0.4)) {
      ctx.fillStyle = rng.chance(0.5) ? 'rgba(255, 250, 235, 0.7)' : 'rgba(238, 205, 200, 0.6)';
      ctx.beginPath();
      ctx.ellipse(point.x, point.y, 1.6, 1.1, rng.range(0, 3), 0, Math.PI * 2);
      ctx.fill();
    }
    if (rng.chance(0.08)) {
      ctx.strokeStyle = 'rgba(112, 122, 78, 0.4)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(point.x - 4, point.y);
      ctx.quadraticCurveTo(point.x, point.y - 3, point.x + 5, point.y + 1);
      ctx.stroke();
    }
  }
  // Coastal scrub: salt-brushed tufts.
  for (let i = 0; i < 130; i += 1) {
    const point = world.randomPointInBiomes(rng, ['coast']);
    if (!point) continue;
    const blades = rng.int(3, 5);
    ctx.strokeStyle = 'rgba(146, 176, 103, 0.55)';
    ctx.lineWidth = 1;
    for (let b = 0; b < blades; b += 1) {
      const lean = rng.range(-5, 5);
      ctx.beginPath();
      ctx.moveTo(point.x + rng.range(-3, 3), point.y);
      ctx.quadraticCurveTo(point.x + lean * 0.3, point.y - 5, point.x + lean, point.y - rng.range(5, 11));
      ctx.stroke();
    }
  }
}

function paintGrassTexture(ctx: CanvasRenderingContext2D, world: IslandWorld, rng: SeededRandom): void {
  for (let i = 0; i < 1450; i += 1) {
    const point = world.randomPlantablePoint(rng);
    if (!point) continue;
    const biome = world.biomeIdAt(point.x, point.y);
    if (biome === 'mountain' || biome === 'beach') continue;
    let dark = 'rgba(53, 115, 54, 0.26)';
    let light = 'rgba(222, 246, 163, 0.26)';
    if (biome === 'savanna') {
      dark = 'rgba(139, 118, 58, 0.24)';
      light = 'rgba(236, 214, 138, 0.28)';
    } else if (biome === 'forest') {
      dark = 'rgba(34, 86, 48, 0.32)';
      light = 'rgba(133, 190, 112, 0.24)';
    } else if (biome === 'coast') {
      dark = 'rgba(84, 130, 72, 0.24)';
      light = 'rgba(214, 238, 168, 0.24)';
    }
    const length = rng.range(2, 7);
    const lean = rng.range(-3.5, 3.5);
    ctx.strokeStyle = rng.chance(0.45) ? dark : light;
    ctx.lineWidth = rng.range(0.7, 1.7);
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
    ctx.quadraticCurveTo(point.x + lean * 0.3, point.y - length * 0.6, point.x + lean, point.y - length);
    ctx.stroke();
  }
}

export function createTerrainCanvas(world: IslandWorld): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = world.width;
  canvas.height = world.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const rng = new SeededRandom(0xec0c4a1);

  const coast = coastlinePoints(0, 280);
  const grassCoast = coastlinePoints(0.033, 280);
  const lushCoast = coastlinePoints(0.066, 280);

  ctx.save();
  ctx.translate(12, 26);
  ctx.filter = 'blur(26px)';
  traceSmoothPath(ctx, coast);
  ctx.fillStyle = 'rgba(8, 55, 68, 0.48)';
  ctx.fill();
  ctx.restore();

  // Wet sand and beach
  const sandGradient = ctx.createLinearGradient(0, 180, 0, 1280);
  sandGradient.addColorStop(0, '#f8e5b2');
  sandGradient.addColorStop(0.55, '#f0d598');
  sandGradient.addColorStop(1, '#e6c585');
  traceSmoothPath(ctx, coast);
  ctx.fillStyle = sandGradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 247, 211, 0.8)';
  ctx.lineWidth = 7;
  ctx.stroke();

  // Shallow ring just outside the shore
  ctx.save();
  ctx.globalAlpha = 0.42;
  traceSmoothPath(ctx, coastlinePoints(-0.012, 280));
  ctx.strokeStyle = '#b9eddc';
  ctx.lineWidth = 18;
  ctx.stroke();
  ctx.restore();

  // Grass
  const grassGradient = ctx.createLinearGradient(390, 190, 1600, 1240);
  grassGradient.addColorStop(0, '#a7d86d');
  grassGradient.addColorStop(0.4, '#8dca5c');
  grassGradient.addColorStop(0.75, '#78bc57');
  grassGradient.addColorStop(1, '#69ad57');
  traceSmoothPath(ctx, grassCoast);
  ctx.fillStyle = grassGradient;
  ctx.fill();

  ctx.save();
  traceSmoothPath(ctx, grassCoast);
  ctx.clip();

  // Soft inland light and hill shading
  const sunGlow = ctx.createRadialGradient(780, 330, 40, 780, 330, 900);
  sunGlow.addColorStop(0, 'rgba(245, 255, 190, 0.26)');
  sunGlow.addColorStop(1, 'rgba(245, 255, 190, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, world.width, world.height);

  const hillGlow = ctx.createRadialGradient(1450, 560, 40, 1450, 560, 480);
  hillGlow.addColorStop(0, 'rgba(255, 239, 163, 0.2)');
  hillGlow.addColorStop(0.7, 'rgba(255, 239, 163, 0.08)');
  hillGlow.addColorStop(1, 'rgba(255, 239, 163, 0)');
  ctx.fillStyle = hillGlow;
  ctx.fillRect(0, 0, world.width, world.height);

  // Biome floors: savanna, forest, mountain, cliff, coast and beach.
  paintBiomeFloor(ctx, world, rng);
  paintBiomePatches(ctx, world, rng);

  // Meadow patches
  for (let i = 0; i < 44; i += 1) {
    const point = world.randomPointInBiomes(rng, ['meadow', 'coast']);
    if (!point) continue;
    const width = rng.range(40, 170);
    const height = rng.range(22, 90);
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.rotate(rng.range(-0.7, 0.7));
    ctx.fillStyle = rng.chance(0.5) ? 'rgba(61, 132, 64, 0.075)' : 'rgba(214, 239, 139, 0.1)';
    ctx.beginPath();
    ctx.ellipse(0, 0, width, height, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Dirt patches and a soft trail
  ctx.globalAlpha = 0.3;
  ctx.strokeStyle = '#d8bb7c';
  ctx.lineCap = 'round';
  ctx.lineWidth = 27;
  ctx.beginPath();
  ctx.moveTo(1030, 1230);
  ctx.bezierCurveTo(1040, 1070, 890, 1010, 965, 840);
  ctx.bezierCurveTo(1010, 740, 1180, 710, 1260, 610);
  ctx.stroke();
  ctx.globalAlpha = 0.26;
  ctx.strokeStyle = '#f2dda3';
  ctx.lineWidth = 14;
  ctx.stroke();
  ctx.globalAlpha = 1;

  for (let i = 0; i < 14; i += 1) {
    const point = world.randomPlantablePoint(rng);
    if (!point) continue;
    ctx.fillStyle = 'rgba(148, 118, 77, 0.12)';
    ctx.beginPath();
    ctx.ellipse(point.x, point.y, rng.range(12, 50), rng.range(7, 26), rng.range(0, 3), 0, Math.PI * 2);
    ctx.fill();
  }

  // Material detail per biome.
  paintSavanna(ctx, world, rng);
  paintForestFloor(ctx, world, rng);
  paintMountain(ctx, world, rng);
  paintCliffs(ctx, world, rng);
  paintBeachAndCoast(ctx, world, rng);

  // Fine grass texture, colour-graded by the biome underneath.
  paintGrassTexture(ctx, world, rng);

  // Wildflowers only where the ground is soft enough to flower.
  const flowerColors = ['#fff9e8', '#f7d36f', '#f19ca8', '#d1b3f3', '#f8f4db'];
  for (let i = 0; i < 120; i += 1) {
    const point = world.randomPointInBiomes(rng, ['meadow', 'coast', 'forest']);
    if (!point) continue;
    drawFlower(ctx, point.x, point.y, rng.range(2.4, 4.7), rng.pick(flowerColors));
  }

  ctx.restore();

  // Trail pebbles and beach details should sit above ground
  for (let i = 0; i < 80; i += 1) {
    const angle = rng.range(0, Math.PI * 2);
    const t = rng.next();
    const x = 1000 + Math.cos(angle) * (790 + t * 20);
    const y = 695 + Math.sin(angle) * (520 + t * 15);
    if (x < 40 || y < 40 || x > world.width - 40 || y > world.height - 40) continue;
    ctx.fillStyle = rng.chance(0.5) ? 'rgba(255, 249, 226, 0.75)' : 'rgba(180, 146, 102, 0.45)';
    ctx.beginPath();
    ctx.ellipse(x, y, rng.range(1.2, 3.4), rng.range(0.8, 2.3), angle, 0, Math.PI * 2);
    ctx.fill();
  }

  // Darker wet-sand line right at the waterline.
  ctx.save();
  ctx.globalAlpha = 0.32;
  traceSmoothPath(ctx, coastlinePoints(0.009, 280));
  ctx.strokeStyle = '#cba86b';
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.restore();

  // Water bodies
  for (let index = 0; index < WATER_BODIES.length; index += 1) {
    const body = WATER_BODIES[index];
    if (!body) continue;
    const shore = waterBodyPoints(index, -16, 100);
    traceSmoothPath(ctx, shore);
    ctx.fillStyle = '#dec893';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 245, 205, 0.55)';
    ctx.lineWidth = 5;
    ctx.stroke();

    const waterPoints = waterBodyPoints(index, 2, 100);
    const lakeGradient = ctx.createRadialGradient(body.cx - 30, body.cy - 30, 15, body.cx, body.cy, body.rx * 1.15);
    lakeGradient.addColorStop(0, '#8ee7d9');
    lakeGradient.addColorStop(0.55, '#54c5c5');
    lakeGradient.addColorStop(1, '#2c9cae');
    traceSmoothPath(ctx, waterPoints);
    ctx.fillStyle = lakeGradient;
    ctx.fill();
    ctx.strokeStyle = 'rgba(40, 132, 138, 0.45)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.save();
    traceSmoothPath(ctx, waterPoints);
    ctx.clip();
    ctx.strokeStyle = 'rgba(233, 255, 243, 0.34)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i += 1) {
      const yy = body.cy - body.ry * 0.5 + i * body.ry * 0.3;
      ctx.beginPath();
      ctx.ellipse(body.cx + rng.range(-20, 20), yy, body.rx * rng.range(0.22, 0.55), 5, 0, 0.1, Math.PI * 1.3);
      ctx.stroke();
    }
    ctx.restore();

    if (index === 0) {
      drawLily(ctx, body.cx - 52, body.cy + 24, 12, true);
      drawLily(ctx, body.cx + 44, body.cy + 36, 9, false);
      drawLily(ctx, body.cx + 10, body.cy - 35, 10, true);
    } else {
      drawLily(ctx, body.cx - 15, body.cy + 8, 7, false);
    }

    for (let i = 0; i < 11; i += 1) {
      const angle = rng.range(0, Math.PI * 2);
      const rx = body.rx * rng.range(0.88, 1.12);
      const ry = body.ry * rng.range(0.88, 1.12);
      drawReeds(ctx, body.cx + Math.cos(angle) * rx, body.cy + Math.sin(angle) * ry, rng.range(9, 18), rng);
    }
  }

  // Rocks
  const rockPositions = [
    [1210, 360, 18, 0.3],
    [1516, 748, 26, -0.4],
    [760, 1060, 15, 0.7],
    [1320, 1110, 21, 0.1],
    [470, 705, 12, 1.2],
    [1660, 510, 14, -0.2],
    [1120, 600, 9, 0.4],
  ] as const;
  for (const [x, y, size, rotation] of rockPositions) {
    drawRock(ctx, x, y, size, rotation);
  }

  // Tiny mushrooms near the lake
  for (let i = 0; i < 22; i += 1) {
    const angle = rng.range(0, Math.PI * 2);
    const x = 648 + Math.cos(angle) * rng.range(190, 245);
    const y = 468 + Math.sin(angle) * rng.range(130, 175);
    if (!world.isPlantableAt(x, y)) continue;
    ctx.fillStyle = '#f1e0c6';
    ctx.fillRect(x - 1, y - 1, 2, 6);
    ctx.fillStyle = rng.chance(0.5) ? '#e8826c' : '#efca8a';
    ctx.beginPath();
    ctx.ellipse(x, y - 2, 4.5, 2.7, 0, Math.PI, 0);
    ctx.fill();
  }

  // Subtle wrapping edge for the island
  ctx.save();
  traceSmoothPath(ctx, grassCoast);
  ctx.strokeStyle = 'rgba(54, 113, 59, 0.18)';
  ctx.lineWidth = 9;
  ctx.stroke();
  ctx.restore();

  // Lush interior tint
  const lushGradient = ctx.createLinearGradient(500, 200, 1500, 1200);
  lushGradient.addColorStop(0, 'rgba(229, 255, 154, 0.1)');
  lushGradient.addColorStop(1, 'rgba(31, 111, 76, 0.08)');
  traceSmoothPath(ctx, lushCoast);
  ctx.fillStyle = lushGradient;
  ctx.fill();

  return canvas;
}

export function createCrackCanvas(world: IslandWorld): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = world.width;
  canvas.height = world.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const rng = new SeededRandom(0xd12a6);
  ctx.save();
  traceSmoothPath(ctx, coastlinePoints(0.05, 280));
  ctx.clip();
  ctx.strokeStyle = 'rgba(113, 76, 38, 0.62)';
  ctx.lineCap = 'round';
  for (let i = 0; i < 150; i += 1) {
    const point = world.randomPlantablePoint(rng);
    if (!point) continue;
    let x = point.x;
    let y = point.y;
    let angle = rng.range(0, Math.PI * 2);
    ctx.lineWidth = rng.range(1, 2.6);
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segments = rng.int(2, 5);
    for (let j = 0; j < segments; j += 1) {
      angle += rng.range(-0.8, 0.8);
      x += Math.cos(angle) * rng.range(6, 20);
      y += Math.sin(angle) * rng.range(4, 12);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
  return canvas;
}
