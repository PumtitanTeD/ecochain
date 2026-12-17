import {
  ANIMAL_CONFIG,
  BALANCE,
  PLANT_CONFIG,
  SEASONS,
  SPECIES_CONFIG,
  isPlantSpecies,
} from '../game/config';
import { clamp, damp, hash2 } from '../game/random';
import { Simulation } from '../game/simulation';
import { WATER_BODIES, coastlinePoints, waterBodyPoints } from '../game/world';
import type { Vec2 } from '../game/world';
import type { Animal, AnimalSpecies, CalendarInfo, Plant, PlantSpecies, SpeciesId, ToolId } from '../game/types';
import { Camera } from './camera';
import { createCrackCanvas, createTerrainCanvas } from './terrain';

export interface PointerState {
  screenX: number;
  screenY: number;
  active: boolean;
}

export interface HoverState {
  id: number;
  kind: 'animal' | 'plant';
}

interface DisplayPosition {
  x: number;
  y: number;
  /** Frame stamp so stale smoothing entries can be dropped without a Set. */
  stamp: number;
}

interface PlantSpriteMetrics {
  width: number;
  height: number;
  /** Scale applied at size 0. */
  base: number;
  /** Extra scale per unit of plant.size. */
  growth: number;
  swaySpeed: number;
  /** Pixels of the sprite that sit below the plant anchor. */
  inset: number;
}

interface AnimalMetrics {
  /** Body width / height in sprite space, used for overlays. */
  bodyRx: number;
  bodyRy: number;
  /** Approximate head height above the animal's ground anchor. */
  headY: number;
  /** Height of the torso where wound marks sit. */
  markY: number;
  /** Height of the affection heart / pregnancy indicator. */
  heartY: number;
  /** Walk bob amplitude. */
  bob: number;
}

/** Pose baked into an animal atlas row in addition to the gait frames. */
type BodyPose = 'normal' | 'calm' | 'crouch';

/**
 * Animal atlas layout, per variant: 0 idle, 1..3 walk, 4 calm/sleep,
 * 5 crouch/ambush, then the same six frames mirrored for left-facing animals.
 */
const LEG_FRAMES = 4;
const CALM_FRAME = LEG_FRAMES;
const CROUCH_FRAME = LEG_FRAMES + 1;
const MIRROR_OFFSET = LEG_FRAMES + 2;

function mod(value: number, base: number): number {
  return ((value % base) + base) % base;
}

function fillBlob(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  rotation: number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
  ctx.fill();
}

function strokeLeg(
  ctx: CanvasRenderingContext2D,
  hipX: number,
  hipY: number,
  footX: number,
  footY: number,
  color: string,
  width: number,
  bend = 0,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(hipX, hipY);
  ctx.quadraticCurveTo((hipX + footX) / 2 + bend, (hipY + footY) / 2, footX, footY);
  ctx.stroke();
}

function drawEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color = '#242a25',
  shine = true,
): void {
  fillBlob(ctx, x, y, radius, radius, 0, color);
  if (shine) fillBlob(ctx, x + radius * 0.28, y - radius * 0.32, radius * 0.34, radius * 0.34, 0, 'rgba(255, 253, 240, 0.9)');
}

function drawClosedEye(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.6, width * 0.34);
  ctx.beginPath();
  ctx.moveTo(x - width, y);
  ctx.quadraticCurveTo(x, y + width * 0.55, x + width, y);
  ctx.stroke();
}

function drawZGlyph(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  alpha: number,
): void {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = 'rgba(236, 246, 255, 0.92)';
  ctx.lineWidth = Math.max(0.7, size * 0.2);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x + size * 0.55, y - size * 0.5);
  ctx.lineTo(x - size * 0.55, y - size * 0.5);
  ctx.lineTo(x + size * 0.55, y + size * 0.5);
  ctx.lineTo(x - size * 0.55, y + size * 0.5);
  ctx.stroke();
  ctx.restore();
}

function buildSmoothPath(points: Vec2[]): Path2D {
  const path = new Path2D();
  if (points.length === 0) return path;
  const first = points[0] as Vec2;
  const last = points[points.length - 1] as Vec2;
  path.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i] as Vec2;
    const next = points[(i + 1) % points.length] as Vec2;
    path.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2);
  }
  path.closePath();
  return path;
}

function mixColor(a: string, b: string, t: number): string {
  const pa = parseColor(a);
  const pb = parseColor(b);
  const amount = clamp(t, 0, 1);
  return `rgb(${Math.round(pa[0] + (pb[0] - pa[0]) * amount)}, ${Math.round(pa[1] + (pb[1] - pa[1]) * amount)}, ${Math.round(pa[2] + (pb[2] - pa[2]) * amount)})`;
}

function parseColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseColor(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawHeart(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, alpha = 1): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + size * 0.75);
  ctx.bezierCurveTo(x - size * 1.4, y - size * 0.25, x - size * 0.62, y - size * 1.15, x, y - size * 0.45);
  ctx.bezierCurveTo(x + size * 0.62, y - size * 1.15, x + size * 1.4, y - size * 0.25, x, y + size * 0.75);
  ctx.fill();
  ctx.restore();
}

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly simulation: Simulation;
  readonly camera: Camera;
  readonly terrain: HTMLCanvasElement;
  pointer: PointerState = { screenX: 0, screenY: 0, active: false };
  activeTool: ToolId = 'pan';
  hover: HoverState | null = null;
  /** Paint a fading movement trail behind every animal. */
  trailsEnabled = false;
  /** Animal highlighted (and trailed) by the inspector, if any. */
  pinnedId: number | null = null;
  /** World-space radius of the cull tool preview. */
  cullRadius = 120;

  private readonly coastPath: Path2D;
  private readonly lakePaths: Path2D[];
  private crackCanvas: HTMLCanvasElement | null = null;
  private readonly fireflies: Vec2[] = [];
  private readonly plantSprites: Record<PlantSpecies, HTMLCanvasElement[][][]>;
  private readonly animalSprites: Record<AnimalSpecies, HTMLCanvasElement[][]>;
  private readonly cloudShadow: HTMLCanvasElement;
  private readonly plantSpriteSizes: Record<PlantSpecies, PlantSpriteMetrics> = {
    grass: { width: 38, height: 48, base: 0.55, growth: 0.7, swaySpeed: 1.55, inset: 4 },
    bush: { width: 64, height: 66, base: 0.5, growth: 0.72, swaySpeed: 0.9, inset: 4 },
    tree: { width: 150, height: 170, base: 0.42, growth: 0.56, swaySpeed: 0.55, inset: 6 },
    mushroom: { width: 34, height: 34, base: 0.72, growth: 0.58, swaySpeed: 1.15, inset: 3 },
  };
  private readonly animalSpriteSizes: Record<AnimalSpecies, { width: number; height: number }> = {
    rabbit: { width: 46, height: 48 },
    deer: { width: 68, height: 76 },
    wolf: { width: 66, height: 48 },
    elephant: { width: 112, height: 92 },
    tiger: { width: 96, height: 64 },
    bear: { width: 92, height: 72 },
    snake: { width: 66, height: 30 },
    crocodile: { width: 104, height: 44 },
    seedbird: { width: 40, height: 40 },
    hawk: { width: 64, height: 44 },
  };
  private readonly animalMetrics: Record<AnimalSpecies, AnimalMetrics> = {
    rabbit: { bodyRx: 15, bodyRy: 8, headY: 20, markY: 10, heartY: 31, bob: 2.2 },
    deer: { bodyRx: 22, bodyRy: 10, headY: 46, markY: 23, heartY: 58, bob: 1.2 },
    wolf: { bodyRx: 18, bodyRy: 8, headY: 27, markY: 14, heartY: 36, bob: 1.2 },
    elephant: { bodyRx: 34, bodyRy: 16, headY: 52, markY: 34, heartY: 72, bob: 0.8 },
    tiger: { bodyRx: 27, bodyRy: 11, headY: 38, markY: 21, heartY: 52, bob: 1.1 },
    bear: { bodyRx: 25, bodyRy: 12, headY: 42, markY: 22, heartY: 56, bob: 1 },
    snake: { bodyRx: 22, bodyRy: 6, headY: 15, markY: 7, heartY: 23, bob: 0.4 },
    crocodile: { bodyRx: 30, bodyRy: 9, headY: 20, markY: 11, heartY: 30, bob: 0.5 },
    seedbird: { bodyRx: 10, bodyRy: 7, headY: 22, markY: 12, heartY: 30, bob: 2.6 },
    hawk: { bodyRx: 16, bodyRy: 7, headY: 24, markY: 14, heartY: 34, bob: 2 },
  };
  private displayPositions = new Map<number, DisplayPosition>();
  private animalFrame = 0;
  private visibleIds = new Int32Array(128);
  private visibleYs = new Float32Array(128);
  private visibleCount = 0;
  private dpr = 1;
  private width = 0;
  private height = 0;
  private shakeX = 0;
  private shakeY = 0;
  private floodOverlay: HTMLCanvasElement | null = null;
  private floodOverlayLevel = -1;
  private floodRipples: Vec2[] = [];

  constructor(canvas: HTMLCanvasElement, simulation: Simulation, camera: Camera) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.');
    this.canvas = canvas;
    this.ctx = ctx;
    this.simulation = simulation;
    this.camera = camera;
    this.terrain = createTerrainCanvas(simulation.world);
    this.coastPath = buildSmoothPath(coastlinePoints(0, 280));
    this.lakePaths = WATER_BODIES.map((_, index) => buildSmoothPath(waterBodyPoints(index, 3, 120)));
    this.plantSprites = {
      grass: this.buildPlantSprites('grass'),
      bush: this.buildPlantSprites('bush'),
      tree: this.buildPlantSprites('tree'),
      mushroom: this.buildPlantSprites('mushroom'),
    };
    this.animalSprites = {
      rabbit: this.buildAnimalSprites('rabbit'),
      deer: this.buildAnimalSprites('deer'),
      wolf: this.buildAnimalSprites('wolf'),
      elephant: this.buildAnimalSprites('elephant'),
      tiger: this.buildAnimalSprites('tiger'),
      bear: this.buildAnimalSprites('bear'),
      snake: this.buildAnimalSprites('snake'),
      crocodile: this.buildAnimalSprites('crocodile'),
      seedbird: this.buildAnimalSprites('seedbird'),
      hawk: this.buildAnimalSprites('hawk'),
    };
    this.cloudShadow = this.buildCloudShadow();
    const coast = coastlinePoints(0.055, 220);
    for (let i = 0; i < 22; i += 1) {
      const point = coast[(i * 37) % coast.length];
      if (!point) continue;
      this.fireflies.push({ x: point.x * 0.78 + 220, y: point.y * 0.78 + 120 });
    }
    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const maxDpr = width < 700 ? 1.6 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    if (this.width === width && this.height === height && this.dpr === dpr) return;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.camera.setViewport(width, height);
  }

  render(dt: number, now: number): void {
    this.resize();
    this.camera.update(dt);
    const ctx = this.ctx;
    const calendar = this.simulation.getCalendar();
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    this.updateShake(now);

    this.drawOcean(now, calendar);
    this.setWorldTransform();
    ctx.drawImage(this.terrain, 0, 0);
    this.drawCloudShadows(now, calendar);
    this.drawScorch();
    this.drawScars();
    this.drawFlood(now);
    this.drawShoreFoam(now);
    this.drawPlants(now);
    // Trails sit above ground cover so they stay readable inside dense forest.
    this.drawTrails(now);
    this.drawAnimals(now);
    this.drawFloodSubmersion();
    this.drawFire(now);
    this.drawLandslide();
    this.drawEarthquakeDust(now);
    this.drawEffects(now);
    this.drawDrought(now, calendar);
    this.setScreenTransform();
    this.drawHeat(now);
    this.drawCold(now);
    this.drawAmbient(now, calendar);
    this.drawWindMotes(now);
    this.drawWeather(now, calendar);
    this.drawDayNight(calendar);
    this.drawFireflies(now, calendar);
    this.drawCursor();
  }

  /** Earthquake camera shake, applied in screen pixels through the world transform. */
  private updateShake(now: number): void {
    this.shakeX = 0;
    this.shakeY = 0;
    const disaster = this.simulation.disaster;
    if (!disaster || disaster.type !== 'earthquake') return;
    const fade = clamp(disaster.remaining / BALANCE.earthquakeDuration, 0, 1);
    const amount = (2.5 + 11 * disaster.severity) * (0.35 + fade * 0.65);
    this.shakeX = (Math.sin(now * 41.7) + Math.sin(now * 67.3) * 0.45) * amount;
    this.shakeY = (Math.cos(now * 37.1) + Math.sin(now * 53.9) * 0.55) * amount * 0.8;
  }

  private setScreenTransform(): void {
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  private setWorldTransform(): void {
    const { x, y, zoom } = this.camera;
    const scale = this.dpr * zoom;
    this.ctx.setTransform(
      scale,
      0,
      0,
      scale,
      this.dpr * (this.width / 2 + this.shakeX - x * zoom),
      this.dpr * (this.height / 2 + this.shakeY - y * zoom),
    );
  }

  private drawOcean(now: number, calendar: CalendarInfo): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const raining = this.simulation.weather === 'rain';
    const gradient = ctx.createLinearGradient(0, 0, w * 0.35, h);
    if (raining) {
      gradient.addColorStop(0, '#5a9ca4');
      gradient.addColorStop(0.45, '#3c8791');
      gradient.addColorStop(1, '#2a6876');
    } else if (calendar.isNight) {
      gradient.addColorStop(0, '#2c7080');
      gradient.addColorStop(0.55, '#226574');
      gradient.addColorStop(1, '#184f60');
    } else {
      gradient.addColorStop(0, '#73d2c0');
      gradient.addColorStop(0.42, '#48b8b4');
      gradient.addColorStop(0.78, '#329fa9');
      gradient.addColorStop(1, '#227f91');
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);

    // Slow current bands: a few long strokes carry the sense of movement without per-wave cost.
    const view = this.camera.viewBounds(200);
    const step = 230;
    const firstY = Math.floor(view.minY / step) * step;
    ctx.strokeStyle = 'rgba(223, 255, 244, 0.095)';
    ctx.lineWidth = 1.2;
    for (let wy = firstY; wy < view.maxY + step; wy += step) {
      const sy = (wy - this.camera.y) * this.camera.zoom + h / 2;
      if (sy < -40 || sy > h + 40) continue;
      ctx.beginPath();
      for (let x = -20; x <= w + 20; x += 44) {
        const yy = sy + Math.sin(x * 0.012 + wy * 0.014 + now * 0.55) * 3.6 + Math.sin(x * 0.033 + now * 0.4) * 1.2;
        if (x === -20) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }

    // Sunlit glints, batched into a single translucent path.
    const glintStep = 235;
    const startX = Math.floor(view.minX / glintStep) * glintStep;
    const startY = Math.floor(view.minY / glintStep) * glintStep;
    ctx.fillStyle = calendar.isNight ? 'rgba(221, 244, 241, 0.16)' : 'rgba(238, 255, 246, 0.22)';
    ctx.beginPath();
    for (let wy = startY; wy < view.maxY + glintStep; wy += glintStep) {
      for (let wx = startX; wx < view.maxX + glintStep; wx += glintStep) {
        const seed = hash2(Math.floor(wx / glintStep), Math.floor(wy / glintStep), 71);
        if (seed < 0.52) continue;
        const sx = ((wx - this.camera.x) * this.camera.zoom + w / 2) + seed * 72;
        const sy = ((wy - this.camera.y) * this.camera.zoom + h / 2) + hash2(seed * 1000, 3, 9) * 82;
        if (sx < -10 || sy < -10 || sx > w + 10 || sy > h + 10) continue;
        const twinkle = (Math.sin(now * 1.15 + seed * 18) + 1) / 2;
        const rx = 2 + twinkle * 3.5;
        ctx.moveTo(sx + rx, sy);
        ctx.ellipse(sx, sy, rx, 0.8 + twinkle, -0.3, 0, Math.PI * 2);
      }
    }
    ctx.fill();

    // Warm morning or evening wash.
    if (!calendar.isNight && (calendar.hour < 9 || calendar.hour > 17)) {
      const sun = ctx.createRadialGradient(w * 0.15, h * 0.1, 10, w * 0.15, h * 0.1, w * 0.8);
      sun.addColorStop(0, 'rgba(255, 208, 128, 0.2)');
      sun.addColorStop(1, 'rgba(255, 208, 128, 0)');
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, w, h);
    }
  }

  private buildCloudShadow(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = 500;
    canvas.height = 320;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    const blobs: Array<[number, number, number, number]> = [
      [210, 150, 190, 90],
      [320, 130, 130, 70],
      [275, 195, 150, 70],
    ];
    for (const [x, y, rx, ry] of blobs) {
      const gradient = ctx.createRadialGradient(x, y, 10, x, y, rx);
      gradient.addColorStop(0, 'rgba(22, 66, 61, 0.16)');
      gradient.addColorStop(0.6, 'rgba(22, 66, 61, 0.08)');
      gradient.addColorStop(1, 'rgba(22, 66, 61, 0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0.15, 0, Math.PI * 2);
      ctx.fill();
    }
    return canvas;
  }

  private drawCloudShadows(now: number, calendar: CalendarInfo): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.clip(this.coastPath);
    const weatherBoost = this.simulation.weather === 'rain' ? 1.55 : this.simulation.weather === 'fog' ? 0.6 : 1;
    ctx.globalAlpha = 0.78 * weatherBoost;
    for (let i = 0; i < 2; i += 1) {
      const x = ((now * (5 + i * 2.2) + i * 950) % 2800) - 380;
      const y = 310 + i * 530 + Math.sin(now * 0.035 + i * 2) * 60;
      const width = 780 + i * 140;
      ctx.drawImage(this.cloudShadow, x - width / 2, y - width * 0.32, width, width * 0.64);
    }
    ctx.globalAlpha = 1;
    if (calendar.isNight) {
      ctx.fillStyle = 'rgba(19, 42, 60, 0.1)';
      ctx.fillRect(0, 0, this.simulation.world.width, this.simulation.world.height);
    }
    ctx.restore();
  }

  private drawScorch(): void {
    const ctx = this.ctx;
    const sim = this.simulation;
    const view = this.camera.viewBounds(40);
    const cell = sim.world.cellSize;
    const startX = Math.max(0, Math.floor(view.minX / cell));
    const endX = Math.min(sim.world.cols - 1, Math.ceil(view.maxX / cell));
    const startY = Math.max(0, Math.floor(view.minY / cell));
    const endY = Math.min(sim.world.rows - 1, Math.ceil(view.maxY / cell));
    for (let iy = startY; iy <= endY; iy += 1) {
      for (let ix = startX; ix <= endX; ix += 1) {
        const index = iy * sim.world.cols + ix;
        const scorch = sim.scorch[index] ?? 0;
        if (scorch < 0.035) continue;
        const x = ix * cell + cell / 2;
        const y = iy * cell + cell / 2;
        ctx.fillStyle = `rgba(53, 43, 34, ${0.14 + scorch * 0.38})`;
        ctx.beginPath();
        ctx.ellipse(x, y, cell * 0.8, cell * 0.64, hash2(ix, iy) * 3, 0, Math.PI * 2);
        ctx.fill();
        if (scorch > 0.32) {
          ctx.fillStyle = `rgba(22, 21, 19, ${0.18 + scorch * 0.2})`;
          ctx.beginPath();
          ctx.ellipse(x + 2, y - 2, cell * 0.46, cell * 0.35, 0.7, 0, Math.PI * 2);
          ctx.fill();
          for (let n = 0; n < 2; n += 1) {
            const seed = hash2(ix + n * 7, iy - n * 3);
            ctx.fillStyle = `rgba(214, 202, 180, ${0.1 + scorch * 0.16})`;
            ctx.beginPath();
            ctx.arc(x + (seed - 0.5) * cell, y + (hash2(iy, ix + n) - 0.5) * cell, 0.8 + seed, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }

  /**
   * Landslide / earthquake scars live in the simulation's per-cell scar grid.
   * Each cell is drawn as a deterministic crack, so the same scar always looks
   * the same without rebuilding a crack canvas or allocating per frame.
   */
  private drawScars(): void {
    const sim = this.simulation;
    const view = this.camera.viewBounds(40);
    const cell = sim.world.cellSize;
    const cols = sim.world.cols;
    const startX = Math.max(0, Math.floor(view.minX / cell));
    const endX = Math.min(cols - 1, Math.ceil(view.maxX / cell));
    const startY = Math.max(0, Math.floor(view.minY / cell));
    const endY = Math.min(sim.world.rows - 1, Math.ceil(view.maxY / cell));
    if (startX > endX || startY > endY) return;
    const ctx = this.ctx;
    const thickness = 1 / Math.sqrt(this.camera.zoom);
    ctx.save();
    ctx.lineCap = 'round';
    for (let iy = startY; iy <= endY; iy += 1) {
      for (let ix = startX; ix <= endX; ix += 1) {
        const scar = sim.scar[iy * cols + ix] ?? 0;
        if (scar < 0.06) continue;
        const x = ix * cell + cell / 2;
        const y = iy * cell + cell / 2;
        const seed = hash2(ix, iy, 137);
        const angle = seed * Math.PI * 2;
        const length = 4 + scar * cell * 0.75;
        const dirX = Math.cos(angle);
        const dirY = Math.sin(angle);
        if (scar > 0.18) {
          ctx.fillStyle = `rgba(126, 106, 79, ${0.12 + scar * 0.22})`;
          ctx.beginPath();
          ctx.ellipse(x, y, cell * 0.62, cell * 0.48, angle, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.strokeStyle = `rgba(66, 50, 34, ${0.26 + scar * 0.45})`;
        ctx.lineWidth = (0.7 + scar * 1.7) * thickness;
        ctx.beginPath();
        ctx.moveTo(x - dirX * length, y - dirY * length);
        ctx.lineTo(x + dirX * length * 0.35 + dirY * 2.5, y + dirY * length * 0.35 - dirX * 2.5);
        ctx.lineTo(x + dirX * length, y + dirY * length);
        ctx.stroke();
        if (scar > 0.4) {
          ctx.lineWidth = (0.5 + scar) * thickness;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - dirY * length * 0.7 - dirX * 2, y + dirX * length * 0.7 - dirY * 2);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  /**
   * Fading movement trails. Enabled globally through `trailsEnabled`, or for the
   * single pinned animal. The whole loop shares one clip and no temporary arrays
   * are created; each trail is stroked twice (faint body, brighter head) so the
   * fade is GPU-cheap even with every animal traced.
   */
  private drawTrails(now: number): void {
    if (!this.trailsEnabled && this.pinnedId === null) return;
    const sim = this.simulation;
    const trails = sim.trails;
    if (trails.size === 0) return;
    const view = this.camera.viewBounds(60);
    if (view.maxX < view.minX) return;
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    const dash = 1 / zoom;
    ctx.save();
    ctx.beginPath();
    ctx.rect(view.minX, view.minY, view.maxX - view.minX, view.maxY - view.minY);
    ctx.clip();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < sim.animals.length; i += 1) {
      const animal = sim.animals[i];
      if (!animal) continue;
      const pinned = animal.id === this.pinnedId;
      if (!pinned && !this.trailsEnabled) continue;
      const trail = trails.get(animal.id);
      if (!trail || trail.length < 2) continue;
      let visible = false;
      for (let p = 0; p < trail.length; p += 1) {
        const point = trail[p];
        if (!point) continue;
        if (point.x >= view.minX && point.x <= view.maxX && point.y >= view.minY && point.y <= view.maxY) {
          visible = true;
          break;
        }
      }
      if (!visible) continue;
      const color = pinned ? '#ffd784' : ANIMAL_CONFIG[animal.species].color;
      const width = (pinned ? 2.6 : 2.1) * dash;
      const brightness = pinned ? 0.72 + Math.sin(now * 2.4) * 0.16 : 0.62;
      ctx.setLineDash(pinned ? [6 * dash, 5 * dash] : []);
      ctx.strokeStyle = rgba(color, brightness * 0.45);
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let p = 0; p < trail.length; p += 1) {
        const point = trail[p];
        if (!point) continue;
        if (p === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
      const headStart = Math.max(0, trail.length - 9);
      ctx.strokeStyle = rgba(color, brightness);
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let p = headStart; p < trail.length; p += 1) {
        const point = trail[p];
        if (!point) continue;
        if (p === headStart) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawFlood(now: number): void {
    const level = this.simulation.getFloodLevel();
    if (level < 0.02) return;
    const sim = this.simulation;
    const elevation = sim.getFloodElevation();
    if (!this.floodOverlay || Math.abs(level - this.floodOverlayLevel) > 0.018) {
      this.buildFloodOverlay(elevation, level);
    }
    const ctx = this.ctx;
    if (!this.floodOverlay) return;
    ctx.drawImage(this.floodOverlay, 0, 0, sim.world.width, sim.world.height);
    ctx.save();
    ctx.strokeStyle = 'rgba(226, 255, 248, 0.3)';
    ctx.lineWidth = 1.1 / Math.sqrt(this.camera.zoom);
    for (let i = 0; i < this.floodRipples.length; i += 1) {
      const point = this.floodRipples[i];
      if (!point) continue;
      const phase = (now * 0.17 + i * 0.37) % 1;
      ctx.globalAlpha = 0.38 * (1 - phase);
      ctx.beginPath();
      ctx.ellipse(point.x, point.y, 4 + phase * 15, 1.2 + phase * 4.5, 0, 0.1, Math.PI * 1.35);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawFloodSubmersion(): void {
    const level = this.simulation.getFloodLevel();
    if (level < 0.25 || !this.floodOverlay) return;
    this.ctx.save();
    this.ctx.globalAlpha = 0.26 * level;
    this.ctx.drawImage(this.floodOverlay, 0, 0, this.simulation.world.width, this.simulation.world.height);
    this.ctx.restore();
  }

  private buildFloodOverlay(waterElevation: number, level: number): void {
    const world = this.simulation.world;
    const scale = 0.5;
    const mask = document.createElement('canvas');
    mask.width = Math.ceil(world.width * scale);
    mask.height = Math.ceil(world.height * scale);
    const maskCtx = mask.getContext('2d');
    if (!maskCtx) return;
    maskCtx.fillStyle = '#3f96ae';
    const ripples: Vec2[] = [];
    for (let iy = 0; iy < world.rows; iy += 1) {
      for (let ix = 0; ix < world.cols; ix += 1) {
        const index = iy * world.cols + ix;
        if (world.land[index] !== 1) continue;
        if ((world.elevation[index] ?? 0) >= waterElevation) continue;
        const x = ix * world.cellSize;
        const y = iy * world.cellSize;
        maskCtx.fillRect(x * scale - 0.6, y * scale - 0.6, world.cellSize * scale + 1.2, world.cellSize * scale + 1.2);
        if ((ix * 7 + iy * 13) % 19 === 0) {
          ripples.push({ x: x + world.cellSize / 2, y: y + world.cellSize / 2 });
        }
      }
    }
    const overlay = document.createElement('canvas');
    overlay.width = mask.width;
    overlay.height = mask.height;
    const overlayCtx = overlay.getContext('2d');
    if (!overlayCtx) return;
    overlayCtx.filter = 'blur(7px)';
    overlayCtx.globalAlpha = 0.82;
    overlayCtx.drawImage(mask, 0, 0);
    overlayCtx.filter = 'none';
    const sheen = overlayCtx.createLinearGradient(0, 0, mask.width, mask.height);
    sheen.addColorStop(0, 'rgba(180, 240, 230, 0.14)');
    sheen.addColorStop(0.6, 'rgba(43, 120, 143, 0.03)');
    sheen.addColorStop(1, 'rgba(18, 80, 100, 0.12)');
    overlayCtx.globalCompositeOperation = 'source-atop';
    overlayCtx.fillStyle = sheen;
    overlayCtx.fillRect(0, 0, overlay.width, overlay.height);
    overlayCtx.globalCompositeOperation = 'source-over';
    overlayCtx.globalAlpha = 1;
    this.floodOverlay = overlay;
    this.floodOverlayLevel = level;
    this.floodRipples = ripples;
  }

  private drawShoreFoam(now: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = 'rgba(238, 255, 244, 0.36)';
    ctx.lineWidth = 2.6 / Math.sqrt(this.camera.zoom);
    ctx.setLineDash([18, 30]);
    ctx.lineDashOffset = -now * 9;
    ctx.stroke(this.coastPath);
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(238, 255, 244, 0.18)';
    ctx.lineWidth = 1;
    for (const lake of this.lakePaths) ctx.stroke(lake);
    ctx.restore();
  }

  private drawPlants(now: number): void {
    const ctx = this.ctx;
    const sim = this.simulation;
    // Generous padding: a tall tree's canopy reaches far past its trunk anchor.
    const view = this.camera.viewBounds(130);
    const swaying = this.camera.zoom > 0.24;
    for (const plant of sim.plants) {
      if (plant.x < view.minX || plant.x > view.maxX || plant.y < view.minY || plant.y > view.maxY) continue;
      this.drawPlantSprite(plant, now, swaying);
    }
    ctx.globalAlpha = 1;
  }

  private drawPlantSprite(plant: Plant, now: number, swaying: boolean): void {
    const ctx = this.ctx;
    const metrics = this.plantSpriteSizes[plant.species];
    const health = clamp(plant.health, 0, 1);
    const bucket = health > 0.8 ? 3 : health > 0.55 ? 2 : health > 0.3 ? 1 : 0;
    const variant = Math.min(2, Math.floor(plant.variant * 3));
    const frames = this.plantSprites[plant.species][bucket]?.[variant];
    if (!frames) return;
    let swayFrame = 1;
    if (swaying) {
      const wave = Math.sin(now * metrics.swaySpeed + plant.sway + plant.variant * 3.1);
      swayFrame = wave < -0.35 ? 0 : wave > 0.35 ? 2 : 1;
    }
    const sprite = frames[swayFrame] ?? frames[1];
    if (!sprite) return;
    const sizeScale = metrics.base + plant.size * metrics.growth;
    const scale = sizeScale * (0.92 + (plant.variant % 0.17));
    ctx.drawImage(
      sprite,
      plant.x - (metrics.width * scale) / 2,
      plant.y - (metrics.height - metrics.inset) * scale,
      metrics.width * scale,
      metrics.height * scale,
    );
  }

  private buildPlantSprites(species: PlantSpecies): HTMLCanvasElement[][][] {
    const metrics = this.plantSpriteSizes[species];
    // Trees are large: 2x supersampling keeps the bake crisp without a 34MB atlas.
    const supersample = species === 'tree' ? 2 : 3;
    const sprites: HTMLCanvasElement[][][] = [];
    for (let bucket = 0; bucket < 4; bucket += 1) {
      const variantRows: HTMLCanvasElement[][] = [];
      for (let variant = 0; variant < 3; variant += 1) {
        const swayFrames: HTMLCanvasElement[] = [];
        for (let swayFrame = 0; swayFrame < 3; swayFrame += 1) {
          const canvas = document.createElement('canvas');
          canvas.width = metrics.width * supersample;
          canvas.height = metrics.height * supersample;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.scale(supersample, supersample);
          ctx.translate(metrics.width / 2, metrics.height - metrics.inset);
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          const health = bucket / 3;
          const sway = swayFrame - 1;
          if (species === 'grass') this.paintGrassSprite(ctx, health, variant, sway);
          else if (species === 'bush') this.paintBushSprite(ctx, health, variant, sway);
          else if (species === 'tree') this.paintTreeSprite(ctx, health, variant, sway);
          else this.paintMushroomSprite(ctx, health, variant, sway);
          swayFrames.push(canvas);
        }
        variantRows.push(swayFrames);
      }
      sprites.push(variantRows);
    }
    return sprites;
  }

  private paintGrassSprite(ctx: CanvasRenderingContext2D, health: number, variant: number, sway: number): void {
    const base = mixColor('#ac9d48', '#43853c', health);
    const mid = mixColor('#cdbb68', '#62a94b', health);
    const tip = mixColor('#e4d08a', '#b5e477', health);
    const shadowWidth = 9.5 + variant * 1.8;
    ctx.fillStyle = 'rgba(41, 83, 47, 0.16)';
    ctx.beginPath();
    ctx.ellipse(1.5, 2, shadowWidth, 2.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineCap = 'round';
    const blades = 8 + variant * 2;
    for (let i = 0; i < blades; i += 1) {
      const t = i / Math.max(1, blades - 1) - 0.5;
      const rootX = t * (11 + variant * 1.7);
      const bladeHeight = 17 + (1 - Math.abs(t)) * 12 + variant * 2.2 + (i % 3) * 1.4;
      const bend = t * 5 + Math.sin(variant * 2.4 + i) * 2.2 + sway * (1.2 + Math.abs(t) * 1.9);
      ctx.strokeStyle = i % 3 === 0 ? mid : base;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(rootX, 0);
      ctx.quadraticCurveTo(rootX + bend * 0.35, -bladeHeight * 0.55, rootX + bend, -bladeHeight);
      ctx.stroke();
      ctx.strokeStyle = tip;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(rootX + 0.4, -bladeHeight * 0.18);
      ctx.quadraticCurveTo(rootX + bend * 0.38, -bladeHeight * 0.58, rootX + bend * 0.85, -bladeHeight * 0.9);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (variant > 0) {
      const flowerX = (variant === 1 ? -4 : 6) + (variant - 1) * 2 + sway * 1.8;
      const flowerY = -24 - variant * 2;
      ctx.strokeStyle = 'rgba(69, 119, 54, 0.8)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.quadraticCurveTo(flowerX * 0.6, -18, flowerX, flowerY);
      ctx.stroke();
      const petalColor = variant === 1 ? '#fff8de' : '#f4d06f';
      for (let petal = 0; petal < 5; petal += 1) {
        const angle = (petal / 5) * Math.PI * 2 + variant * 1.4;
        ctx.fillStyle = petalColor;
        ctx.beginPath();
        ctx.ellipse(flowerX + Math.cos(angle) * 2.2, flowerY + Math.sin(angle) * 1.7, 1.9, 1.2, angle, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#e7b748';
      ctx.beginPath();
      ctx.arc(flowerX, flowerY, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private paintBushSprite(ctx: CanvasRenderingContext2D, health: number, variant: number, sway: number): void {
    const dark = mixColor('#6f6440', '#1f6b47', health);
    const mid = mixColor('#968237', '#3d9b57', health);
    const light = mixColor('#c0a74f', '#76c568', health);
    const size = 0.94 + variant * 0.08;
    ctx.fillStyle = 'rgba(38, 78, 44, 0.2)';
    ctx.beginPath();
    ctx.ellipse(2, 2, 18 * size, 5 * size, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5c6d3f';
    ctx.lineWidth = 2.4 * size;
    ctx.beginPath();
    ctx.moveTo(-1, 1);
    ctx.quadraticCurveTo(1, -8, 0, -14 * size);
    ctx.stroke();
    const clusters: Array<[number, number, number, string]> = [
      [-10, -15, 9.6, dark],
      [7, -17, 10.4, mid],
      [-2, -25, 9.8, light],
      [12, -27, 6.5, light],
      [-13, -24, 6.2, mid],
      [2, -14, 8.2, dark],
      [-3, -32, 5.8, light],
      [7, -32, 4.4, mid],
    ];
    for (let i = 0; i < clusters.length; i += 1) {
      const cluster = clusters[i];
      if (!cluster) continue;
      const [dx, dy, radius, color] = cluster;
      const shift = Math.sin(variant * 2.2 + i) * 1.4 + sway * (1.1 + (i % 2) * 0.7);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc((dx + shift) * size, dy * size, radius * size, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(243, 255, 184, 0.12)';
      ctx.beginPath();
      ctx.arc((dx + shift) * size - radius * 0.25, dy * size - radius * 0.3, radius * 0.53 * size, 0, Math.PI * 2);
      ctx.fill();
    }
    if (variant > 0) {
      const berries = variant === 1 ? 3 : 5;
      for (let i = 0; i < berries; i += 1) {
        const angle = i * 2.4 + variant;
        ctx.fillStyle = i % 2 === 0 ? '#f4a84c' : '#e9695d';
        ctx.beginPath();
        ctx.arc(Math.cos(angle) * 13, -18 + Math.sin(angle) * 8, 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /**
   * Tall tree: 150x170 bake with a trunk, layered canopy and three silhouettes.
   * Health buckets wilt the palette and thin the canopy; sway frames bend the
   * crown layer by layer so tall trees move slower than grass.
   */
  private paintTreeSprite(ctx: CanvasRenderingContext2D, health: number, variant: number, sway: number): void {
    const trunk = mixColor('#6b5138', '#846444', health);
    const bark = 'rgba(58, 42, 28, 0.8)';
    const leafDark = mixColor('#6d5c33', PLANT_CONFIG.tree.darkColor, health);
    const leafMid = mixColor('#8e7c3c', PLANT_CONFIG.tree.color, health);
    const leafLight = mixColor('#c6ae67', PLANT_CONFIG.tree.accent, health);
    const density = 0.34 + health * 0.66;

    fillBlob(ctx, 1, 1, 34 + variant * 3, 9.5, 0, 'rgba(37, 66, 47, 0.2)');

    // A few fallen leaves under the crown.
    for (let i = 0; i < 5; i += 1) {
      const seed = hash2(variant, i, 12);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(122, 92, 50, 0.35)' : 'rgba(86, 104, 48, 0.3)';
      ctx.beginPath();
      ctx.ellipse(-20 + seed * 40, 2 + seed * 5, 2.4, 1.1, seed * 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Roots and trunk.
    ctx.fillStyle = trunk;
    ctx.beginPath();
    ctx.moveTo(-11, 2);
    ctx.quadraticCurveTo(-8, 1, -8.5, -8);
    ctx.quadraticCurveTo(-10, 3, -17, 4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(11, 2);
    ctx.quadraticCurveTo(8, 1, 8.5, -8);
    ctx.quadraticCurveTo(10, 3, 17, 4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = trunk;
    ctx.beginPath();
    ctx.moveTo(-9.5, 2);
    ctx.quadraticCurveTo(-7.5, -24, -5.5, -54);
    ctx.lineTo(5.5, -54);
    ctx.quadraticCurveTo(7.5, -24, 9.5, 2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = bark;
    ctx.lineWidth = 1.1;
    for (let i = 0; i < 4; i += 1) {
      const bx = -4 + i * 2.6;
      ctx.beginPath();
      ctx.moveTo(bx, -4);
      ctx.quadraticCurveTo(bx + 1.5, -24, bx + 0.5, -46);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(248, 233, 200, 0.16)';
    ctx.beginPath();
    ctx.moveTo(-6, -6);
    ctx.quadraticCurveTo(-4.5, -28, -3.5, -50);
    ctx.lineTo(-1.5, -50);
    ctx.quadraticCurveTo(-2.5, -28, -3.8, -6);
    ctx.closePath();
    ctx.fill();

    // Spreading limbs behind the canopy.
    ctx.strokeStyle = trunk;
    ctx.lineCap = 'round';
    const limbs: Array<[number, number, number, number]> = [
      [-4, -48, -32, -86],
      [-2, -52, 28, -92],
      [-3, -60, -14, -108],
      [0, -62, 18, -112],
    ];
    for (const [x1, y1, x2, y2] of limbs) {
      ctx.lineWidth = 4.4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo((x1 + x2) / 2 - 4, (y1 + y2) / 2 + 6, x2, y2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(240, 222, 182, 0.14)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x1 + 1, y1);
      ctx.quadraticCurveTo((x1 + x2) / 2 - 3, (y1 + y2) / 2 + 6, x2, y2);
      ctx.stroke();
      ctx.strokeStyle = trunk;
    }

    type Cluster = [number, number, number];
    const broad: Array<[Cluster[], Cluster[], Cluster[]]> = [
      [
        [[-29, -92, 26], [4, -96, 30], [30, -88, 24], [-8, -76, 22], [20, -72, 19], [-22, -74, 16]],
        [[-20, -100, 22], [8, -110, 24], [27, -99, 20], [-2, -88, 18], [17, -88, 17]],
        [[-14, -112, 14], [10, -122, 15], [26, -109, 12], [-1, -102, 13]],
      ],
      [
        [[-19, -100, 22], [7, -106, 25], [23, -94, 20], [-4, -82, 20], [14, -80, 16]],
        [[-13, -118, 19], [10, -126, 21], [23, -110, 17], [1, -100, 16]],
        [[-7, -134, 13], [13, -138, 13], [21, -122, 11]],
      ],
      [
        [[-31, -86, 27], [2, -98, 26], [29, -84, 22], [-10, -72, 20], [35, -99, 15]],
        [[-25, -98, 21], [5, -114, 22], [35, -106, 16], [16, -94, 15]],
        [[-17, -110, 14], [9, -126, 13], [33, -118, 11], [-4, -98, 15]],
      ],
    ];
    const layers = broad[variant] ?? (broad[0] as [Cluster[], Cluster[], Cluster[]]);
    const palette = [leafDark, leafMid, leafLight];
    for (let layer = 0; layer < 3; layer += 1) {
      const clusters = layers[layer];
      if (!clusters) continue;
      const shift = sway * (1.4 + layer * 0.8);
      for (let i = 0; i < clusters.length; i += 1) {
        const cluster = clusters[i];
        if (!cluster) continue;
        const [cx, cy, radius] = cluster;
        if ((i * 7 + variant * 3 + layer * 5) % 10 / 10 > density) continue;
        const drift = shift + Math.sin(variant * 2.2 + i + layer) * 1.1;
        fillBlob(ctx, cx + drift, cy, radius, radius * 0.86, 0, palette[layer] ?? leafMid);
        fillBlob(ctx, cx + drift - radius * 0.24, cy - radius * 0.26, radius * 0.55, radius * 0.4, -0.4, 'rgba(240, 255, 190, 0.14)');
        // Leaf notches keep the canopy from reading as a plain circle.
        ctx.strokeStyle = 'rgba(16, 54, 38, 0.22)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(cx + drift - radius * 0.7, cy + radius * 0.2);
        ctx.quadraticCurveTo(cx + drift - radius * 0.2, cy - radius * 0.5, cx + drift + radius * 0.55, cy + radius * 0.15);
        ctx.stroke();
      }
    }
    if (health < 0.42) {
      // Bare twigs show through a dying crown.
      ctx.strokeStyle = 'rgba(74, 56, 38, 0.8)';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 6; i += 1) {
        const seed = hash2(variant, i, 44);
        const angle = -Math.PI * (0.15 + seed * 0.7);
        ctx.beginPath();
        ctx.moveTo(0, -58);
        ctx.quadraticCurveTo(Math.cos(angle) * 18, -74, Math.cos(angle) * (30 + seed * 12), -74 + Math.sin(angle) * (22 + seed * 16));
        ctx.stroke();
      }
    }
  }

  /** Mushroom: 34x34 cap + stem + spots. Big enough to read at play zoom. */
  private paintMushroomSprite(ctx: CanvasRenderingContext2D, health: number, variant: number, sway: number): void {
    const stem = mixColor('#b7a488', '#f2e6d1', health);
    const stemShade = mixColor('#8e7c62', '#cfbea4', health);
    const capDark = mixColor('#6b3f2c', PLANT_CONFIG.mushroom.darkColor, health);
    const capMid = mixColor('#a5674d', PLANT_CONFIG.mushroom.color, health);
    const capLight = mixColor('#d9a184', PLANT_CONFIG.mushroom.accent, health);
    const tilt = sway * 0.06;
    fillBlob(ctx, 1, 1, 8.4, 2.6, 0, 'rgba(44, 70, 46, 0.2)');

    ctx.fillStyle = stem;
    ctx.beginPath();
    ctx.moveTo(-3.1, 1);
    ctx.quadraticCurveTo(-3.8, -6, -2.6, -12);
    ctx.lineTo(2.6, -12);
    ctx.quadraticCurveTo(3.8, -6, 3.1, 1);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = stemShade;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-1.4, 0);
    ctx.quadraticCurveTo(-1.8, -6, -1.2, -11);
    ctx.stroke();
    // Skirt ring.
    ctx.fillStyle = stemShade;
    ctx.beginPath();
    ctx.ellipse(0, -8.6, 4.1, 1.4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(sway * 1.1, 0);
    ctx.rotate(tilt);
    const cap = ctx.createLinearGradient(0, -26, 0, -12);
    cap.addColorStop(0, capLight);
    cap.addColorStop(0.55, capMid);
    cap.addColorStop(1, capDark);
    ctx.fillStyle = cap;
    ctx.beginPath();
    ctx.moveTo(-12.5, -12.5);
    ctx.quadraticCurveTo(-12, -23.5, 0, -24.5);
    ctx.quadraticCurveTo(12, -23.5, 12.5, -12.5);
    ctx.quadraticCurveTo(6, -10.8, 0, -11.2);
    ctx.quadraticCurveTo(-6, -10.8, -12.5, -12.5);
    ctx.closePath();
    ctx.fill();
    // Gills under the cap.
    ctx.strokeStyle = 'rgba(72, 44, 34, 0.5)';
    ctx.lineWidth = 0.7;
    for (let i = 0; i < 5; i += 1) {
      const gx = -7 + i * 3.5;
      ctx.beginPath();
      ctx.moveTo(gx, -11.6);
      ctx.lineTo(gx * 0.72, -13.8);
      ctx.stroke();
    }
    // Spots.
    const spots: Array<[number, number, number]> = variant === 0
      ? [[-5.5, -18.5, 1.8], [2.5, -20.5, 2.1], [6.5, -15.5, 1.3]]
      : variant === 1
        ? [[-7, -16.5, 1.4], [-1, -21, 1.9], [5, -18.5, 1.6], [8, -14, 1]]
        : [[-4, -21, 2], [4, -18, 1.4], [-8, -14.5, 1.2], [1, -15, 1.1]];
    ctx.fillStyle = capLight;
    for (const [sx, sy, radius] of spots) {
      ctx.beginPath();
      ctx.ellipse(sx, sy, radius, radius * 0.78, 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.beginPath();
    ctx.ellipse(-4.5, -21, 4.4, 2.1, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawAnimals(now: number): void {
    const ctx = this.ctx;
    const sim = this.simulation;
    const view = this.camera.viewBounds(90);
    const animals = sim.animals;
    const frame = this.animalFrame + 1;
    this.animalFrame = frame;
    this.visibleCount = 0;

    // One pass updates the smoothing map, drops stale entries by frame stamp and
    // collects visible animals into reusable typed buffers (no per-frame arrays).
    for (let index = 0; index < animals.length; index += 1) {
      const animal = animals[index];
      if (!animal) continue;
      let position = this.displayPositions.get(animal.id);
      if (!position) {
        position = { x: animal.x, y: animal.y, stamp: frame };
        this.displayPositions.set(animal.id, position);
      } else {
        const distance = Math.hypot(position.x - animal.x, position.y - animal.y);
        if (distance > 130) {
          position.x = animal.x;
          position.y = animal.y;
        } else {
          position.x = damp(position.x, animal.x, 17, 1 / 60);
          position.y = damp(position.y, animal.y, 17, 1 / 60);
        }
        position.stamp = frame;
      }
      if (position.x < view.minX || position.x > view.maxX || position.y < view.minY || position.y > view.maxY) continue;
      if (this.visibleCount >= this.visibleIds.length) this.growAnimalBuffers();
      this.visibleIds[this.visibleCount] = index;
      this.visibleYs[this.visibleCount] = position.y;
      this.visibleCount += 1;
    }
    for (const [id, position] of this.displayPositions) {
      if (position.stamp !== frame) this.displayPositions.delete(id);
    }

    // Depth sort by display Y so lower animals overlap higher ones.
    for (let i = 1; i < this.visibleCount; i += 1) {
      const id = this.visibleIds[i] ?? 0;
      const y = this.visibleYs[i] ?? 0;
      let j = i - 1;
      while (j >= 0 && (this.visibleYs[j] ?? 0) > y) {
        this.visibleIds[j + 1] = this.visibleIds[j] ?? 0;
        this.visibleYs[j + 1] = this.visibleYs[j] ?? 0;
        j -= 1;
      }
      this.visibleIds[j + 1] = id;
      this.visibleYs[j + 1] = y;
    }

    // Nests are world features: draw every nest in view, even when its owner has
    // wandered off to forage. They sit on the ground underneath all animals.
    for (let index = 0; index < animals.length; index += 1) {
      const animal = animals[index];
      if (animal && animal.nestX !== null) this.drawNest(animal);
    }
    for (let k = 0; k < this.visibleCount; k += 1) {
      const animal = animals[this.visibleIds[k] ?? 0];
      const position = animal ? this.displayPositions.get(animal.id) : undefined;
      if (animal && position) this.drawAnimal(animal, position.x, position.y, now);
    }
    ctx.globalAlpha = 1;
  }

  private growAnimalBuffers(): void {
    const nextSize = Math.max(64, this.visibleIds.length * 2);
    const ids = new Int32Array(nextSize);
    ids.set(this.visibleIds);
    const ys = new Float32Array(nextSize);
    ys.set(this.visibleYs);
    this.visibleIds = ids;
    this.visibleYs = ys;
  }

  /** Twig / earth nest ring, subtle and scaled by zoom so it never shouts. */
  private drawNest(animal: Animal): void {
    const nestX = animal.nestX;
    const nestY = animal.nestY;
    if (nestX === null || nestY === null) return;
    const zoom = this.camera.zoom;
    if (zoom < 0.24) return;
    const view = this.camera.viewBounds(40);
    if (nestX < view.minX || nestX > view.maxX || nestY < view.minY || nestY > view.maxY) return;
    const cfg = ANIMAL_CONFIG[animal.species];
    const metrics = this.animalMetrics[animal.species];
    const radius = Math.max(10, metrics.bodyRx * 0.95);
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(nestX, nestY);
    fillBlob(ctx, 0.8, 1.4, radius * 1.05, radius * 0.55, 0, 'rgba(82, 63, 42, 0.16)');
    fillBlob(ctx, 0, 0, radius * 0.74, radius * 0.38, 0, 'rgba(124, 98, 62, 0.2)');
    // Raised twig rim.
    ctx.strokeStyle = rgba(cfg.darkColor, 0.5);
    ctx.lineWidth = Math.max(0.7, 1.5 / zoom);
    ctx.beginPath();
    ctx.ellipse(0, 0, radius * 0.82, radius * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineCap = 'round';
    for (let i = 0; i < 8; i += 1) {
      const seed = hash2(animal.id, i, 21);
      const angle = (i / 8) * Math.PI * 2 + seed * 0.6;
      const inner = radius * 0.6;
      const outer = radius * (1 + seed * 0.22);
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(92, 68, 42, 0.62)' : rgba(cfg.darkColor, 0.58);
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner * 0.5);
      ctx.quadraticCurveTo(
        Math.cos(angle + 0.1) * (inner + outer) * 0.5,
        Math.sin(angle + 0.1) * (inner + outer) * 0.26 - 1.8,
        Math.cos(angle + 0.22) * outer,
        Math.sin(angle + 0.22) * outer * 0.5,
      );
      ctx.stroke();
    }
    // Light inner hollow catches the sun.
    ctx.strokeStyle = 'rgba(244, 233, 204, 0.3)';
    ctx.lineWidth = Math.max(0.5, 0.9 / zoom);
    ctx.beginPath();
    ctx.ellipse(0, -radius * 0.06, radius * 0.45, radius * 0.22, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawAnimal(animal: Animal, x: number, y: number, now: number): void {
    const ctx = this.ctx;
    const cfg = ANIMAL_CONFIG[animal.species];
    const metrics = this.animalMetrics[animal.species];
    const juvenile = clamp(animal.age / cfg.matureAge, 0, 1);
    const scale = (0.6 + juvenile * 0.4) * (0.92 + animal.variant * 0.16);
    const sleeping = animal.state === 'sleep';
    const resting = animal.state === 'rest';
    const calm = sleeping || resting;
    const crouched = animal.state === 'stalk' || animal.state === 'ambush';
    const moving = !calm;
    const phase = animal.movementPhase;
    const bob = moving ? Math.abs(Math.sin(phase * 1.8)) * metrics.bob * (crouched ? 0.35 : 1) : 0;
    const hovered = this.hover?.kind === 'animal' && this.hover.id === animal.id;
    const zoom = this.camera.zoom;

    if (animal.sick) {
      const pulse = 0.5 + Math.sin(now * 2.4 + animal.variant * 8) * 0.18;
      ctx.save();
      ctx.fillStyle = `rgba(161, 198, 116, ${0.1 + pulse * 0.06})`;
      ctx.beginPath();
      ctx.ellipse(x, y - 1, (metrics.bodyRx + 4) * scale, 10 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(190, 220, 135, ${0.22 + pulse * 0.12})`;
      ctx.lineWidth = 1.1 / zoom;
      ctx.setLineDash([3 / zoom, 5 / zoom]);
      ctx.beginPath();
      ctx.ellipse(x, y - 1, (metrics.bodyRx + 2) * scale, 9 * scale, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (hovered) {
      ctx.save();
      ctx.strokeStyle = rgba(cfg.accent, 0.9);
      ctx.lineWidth = 1.8 / zoom;
      ctx.setLineDash([4 / zoom, 4 / zoom]);
      ctx.beginPath();
      ctx.ellipse(x, y, (metrics.bodyRx + 2) * scale, 9 * scale, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const variant = Math.min(2, Math.floor(animal.variant * 3));
    const frames = this.animalSprites[animal.species][variant];
    const spriteSize = this.animalSpriteSizes[animal.species];
    if (!frames || frames.length === 0) return;
    const movingGait = moving && !crouched
      ? 1 + (Math.floor((((animal.movementPhase * 0.9) % (Math.PI * 2)) / (Math.PI * 2)) * 3 + animal.variant) % 3)
      : 0;
    const facingOffset = animal.facing < 0 ? MIRROR_OFFSET : 0;
    const frameIndex = calm ? CALM_FRAME + facingOffset : crouched ? CROUCH_FRAME + facingOffset : movingGait + facingOffset;
    const sprite = frames[frameIndex] ?? frames[facingOffset] ?? frames[0];
    if (!sprite) return;
    const spriteWidth = spriteSize.width * scale;
    const spriteHeight = spriteSize.height * scale;
    ctx.drawImage(
      sprite,
      x - spriteWidth / 2,
      y - bob - (spriteSize.height - 6) * scale,
      spriteWidth,
      spriteHeight,
    );

    // Inspector pin: a bright pulsing ring plus a small caret over the animal.
    if (this.pinnedId === animal.id) {
      const pulse = 0.5 + Math.sin(now * 2.6) * 0.5;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 213, 118, ${0.55 + pulse * 0.35})`;
      ctx.lineWidth = 2 / zoom;
      ctx.setLineDash([6 / zoom, 4 / zoom]);
      ctx.lineDashOffset = -now * 14;
      ctx.beginPath();
      ctx.ellipse(x, y - 2, (metrics.bodyRx + 7) * scale, (metrics.bodyRx * 0.42 + 5) * scale, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = `rgba(255, 219, 132, ${0.65 + pulse * 0.3})`;
      const caretY = y - (metrics.headY + 22) * scale;
      ctx.beginPath();
      ctx.moveTo(x, caretY + 5 / zoom + 4);
      ctx.lineTo(x - 4 / zoom - 2, caretY);
      ctx.lineTo(x + 4 / zoom + 2, caretY);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    if (animal.gestation > 0) {
      drawHeart(ctx, x + animal.facing * 10, y - metrics.heartY * scale, 3.4 * scale, '#ff9eae', 0.8 + Math.sin(now * 2) * 0.15);
    }

    // Small red cross bandage on wounded animals.
    if (animal.injury > 0.15) {
      const size = (2.2 + animal.injury * 2.1) * scale;
      ctx.save();
      ctx.translate(x - animal.facing * metrics.bodyRx * 0.24 * scale, y - metrics.markY * scale);
      ctx.rotate(animal.facing < 0 ? 0.55 : -0.55);
      ctx.globalAlpha = clamp(0.55 + animal.injury * 0.45, 0, 1);
      ctx.fillStyle = 'rgba(248, 243, 234, 0.95)';
      ctx.fillRect(-size, -size * 0.42, size * 2, size * 0.84);
      ctx.fillStyle = 'rgba(205, 62, 54, 0.95)';
      ctx.fillRect(-size * 0.17, -size * 0.42, size * 0.34, size * 0.84);
      ctx.fillRect(-size, -size * 0.17, size * 2, size * 0.34);
      ctx.restore();
    }

    // Sleep puffs: three drifting "z" glyphs, only while asleep.
    if (sleeping) {
      for (let i = 0; i < 3; i += 1) {
        const cycle = (now * 0.42 + i * 0.33) % 1;
        const px = x + animal.facing * (metrics.bodyRx * 0.5 + cycle * 13) * scale + Math.sin(now * 0.9 + i * 1.7) * 3;
        const py = y - (metrics.headY + 7) * scale - cycle * 20;
        drawZGlyph(ctx, px, py, (4 + i * 1.4) * scale, (1 - cycle) * (0.42 + i * 0.06));
      }
    }

    if (animal.sick) {
      const headY = metrics.headY * 0.86;
      for (let i = 0; i < 5; i += 1) {
        const drift = Math.sin(now * 1.8 + i * 2.1) * 5;
        const offset = (now * 9 + i * 8) % 28;
        ctx.fillStyle = `rgba(170, 216, 120, ${0.18 + (1 - offset / 28) * 0.48})`;
        ctx.beginPath();
        ctx.arc(x + animal.facing * 7 + drift, y - headY * scale - offset, 1.5 + (i % 2) * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(29, 58, 44, 0.72)';
      ctx.beginPath();
      ctx.arc(x, y - (headY + 24) * scale, 5.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(198, 228, 138, 0.95)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x - 2.1, y - (headY + 24) * scale);
      ctx.lineTo(x + 2.1, y - (headY + 24) * scale);
      ctx.moveTo(x, y - (headY + 26.1) * scale);
      ctx.lineTo(x, y - (headY + 21.9) * scale);
      ctx.stroke();
    }
  }

  /**
   * Bakes one variant row per species: 0 idle, 1..3 gait, 4 calm/sleep,
   * 5 crouch/ambush, then all six frames mirrored for left-facing animals.
   * Small species bake at 3x, large ones at 2x to keep the atlas memory sane.
   */
  private buildAnimalSprites(species: AnimalSpecies): HTMLCanvasElement[][] {
    const size = this.animalSpriteSizes[species];
    // Only the tiny species need 3x; larger bodies stay crisp at 2x and keep the
    // atlas around 30MB instead of 40MB (PC + mobile memory budget).
    const supersample = size.width <= 48 ? 3 : 2;
    const metrics = this.animalMetrics[species];
    const variants = [0.18, 0.5, 0.82];
    const rows: HTMLCanvasElement[][] = [];
    for (const variant of variants) {
      const rightFacing: HTMLCanvasElement[] = [];
      for (let frame = 0; frame < MIRROR_OFFSET; frame += 1) {
        const canvas = document.createElement('canvas');
        canvas.width = size.width * supersample;
        canvas.height = size.height * supersample;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.scale(supersample, supersample);
        ctx.translate(size.width / 2, size.height - 6);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.fillStyle = 'rgba(37, 63, 48, 0.22)';
        ctx.beginPath();
        ctx.ellipse(0, 1, metrics.bodyRx * 1.15, metrics.bodyRy * 0.55 + 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
        const fake = { species, variant, gestation: 0 } as Animal;
        const moving = frame > 0 && frame <= LEG_FRAMES;
        const pose: BodyPose = frame === CALM_FRAME ? 'calm' : frame === CROUCH_FRAME ? 'crouch' : 'normal';
        const phase = frame === 0 ? 0 : pose === 'normal' ? (frame - 1) * ((Math.PI * 2) / 3) + variant * 0.8 : variant * 1.4;
        this.paintAnimalBody(ctx, species, fake, phase, moving, pose);
        rightFacing.push(canvas);
      }
      const row: HTMLCanvasElement[] = rightFacing.slice();
      for (const source of rightFacing) {
        const mirrored = document.createElement('canvas');
        mirrored.width = source.width;
        mirrored.height = source.height;
        const mctx = mirrored.getContext('2d');
        if (mctx) {
          mctx.translate(mirrored.width, 0);
          mctx.scale(-1, 1);
          mctx.drawImage(source, 0, 0);
        }
        row.push(mirrored);
      }
      rows.push(row);
    }
    return rows;
  }

  private paintAnimalBody(
    ctx: CanvasRenderingContext2D,
    species: AnimalSpecies,
    animal: Animal,
    phase: number,
    moving: boolean,
    pose: BodyPose,
  ): void {
    switch (species) {
      case 'rabbit':
        this.drawRabbitBody(ctx, animal, phase, moving, pose);
        break;
      case 'deer':
        this.drawDeerBody(ctx, animal, phase, moving, pose);
        break;
      case 'wolf':
        this.drawWolfBody(ctx, animal, phase, moving, pose);
        break;
      case 'elephant':
        this.drawElephantBody(ctx, animal, phase, moving, pose);
        break;
      case 'tiger':
        this.drawTigerBody(ctx, animal, phase, moving, pose);
        break;
      case 'bear':
        this.drawBearBody(ctx, animal, phase, moving, pose);
        break;
      case 'snake':
        this.drawSnakeBody(ctx, animal, phase, moving, pose);
        break;
      case 'crocodile':
        this.drawCrocodileBody(ctx, animal, phase, moving, pose);
        break;
      case 'seedbird':
        this.drawSeedbirdBody(ctx, animal, phase, moving, pose);
        break;
      case 'hawk':
        this.drawHawkBody(ctx, animal, phase, moving, pose);
        break;
      default:
        break;
    }
  }

  private paintRabbitStanding(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean): void {
    const cream = mixColor('#f5e8d1', '#d8c7ac', animal.variant * 0.6);
    const shade = '#c9b18f';
    const pink = '#eda6a5';
    const legSwing = moving ? Math.sin(phase * 3.4) * 2.6 : 0;

    ctx.strokeStyle = 'rgba(117, 88, 60, 0.5)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-4, -5);
    ctx.lineTo(-6 + legSwing, -1);
    ctx.moveTo(4, -5);
    ctx.lineTo(6 - legSwing, -1);
    ctx.stroke();

    ctx.fillStyle = cream;
    ctx.beginPath();
    ctx.ellipse(-2, -9, 11, 8, -0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#efe0c8';
    ctx.beginPath();
    ctx.ellipse(-1, -6, 7.4, 5.4, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = cream;
    ctx.beginPath();
    ctx.arc(-10, -10, 4.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fbf6e9';
    ctx.beginPath();
    ctx.arc(-11.5, -11, 2.7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = cream;
    ctx.beginPath();
    ctx.arc(8, -15, 6.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.ellipse(11, -11, 3.7, 2.8, 0.2, 0, Math.PI * 2);
    ctx.fill();

    // Long ears
    ctx.save();
    ctx.translate(6, -19);
    ctx.rotate(-0.3 + Math.sin(phase * 0.7) * 0.04);
    ctx.fillStyle = cream;
    ctx.beginPath();
    ctx.ellipse(0, -6.5, 2.8, 7.6, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pink;
    ctx.beginPath();
    ctx.ellipse(0, -6.3, 1.35, 5.5, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.translate(10.5, -18.5);
    ctx.rotate(0.25 - Math.cos(phase * 0.65) * 0.04);
    ctx.fillStyle = cream;
    ctx.beginPath();
    ctx.ellipse(0, -6, 2.5, 7, 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pink;
    ctx.beginPath();
    ctx.ellipse(0, -6, 1.15, 5.1, 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#2d2c2a';
    ctx.beginPath();
    ctx.arc(10.6, -16.6, 1.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff8e9';
    ctx.beginPath();
    ctx.arc(10.85, -16.9, 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d5807d';
    ctx.beginPath();
    ctx.arc(13.6, -13.4, 1.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(90, 70, 55, 0.45)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(13.8, -13);
    ctx.lineTo(18, -14.5);
    ctx.moveTo(13.8, -12.6);
    ctx.lineTo(18, -11.5);
    ctx.stroke();

    if (animal.gestation > 0) {
      ctx.fillStyle = 'rgba(240, 178, 174, 0.4)';
      ctx.beginPath();
      ctx.ellipse(-4, -6.5, 7, 4.4, 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private paintDeerStanding(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean): void {
    const coat = mixColor('#d4a064', '#b6834e', animal.variant * 0.7);
    const light = '#ead1a5';
    const dark = '#7c5439';
    const legSwing = moving ? Math.sin(phase * 2.8) * 3.2 : 0;

    ctx.strokeStyle = dark;
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i += 1) {
      const legX = -11 + i * 8;
      const swing = (i % 2 === 0 ? legSwing : -legSwing) * 0.8;
      ctx.beginPath();
      ctx.moveTo(legX, -12);
      ctx.quadraticCurveTo(legX + swing * 0.4, -6, legX + swing, 0);
      ctx.stroke();
      ctx.strokeStyle = '#5d4432';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(legX + swing - 1.3, -0.4);
      ctx.lineTo(legX + swing + 1.4, -0.4);
      ctx.stroke();
      ctx.strokeStyle = dark;
      ctx.lineWidth = 2.1;
    }

    ctx.fillStyle = coat;
    ctx.beginPath();
    ctx.ellipse(-1, -20, 17, 9.5, -0.04, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.ellipse(2, -15.5, 11, 4.7, -0.04, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = coat;
    for (let i = 0; i < 5; i += 1) {
      ctx.beginPath();
      ctx.arc(-8 + i * 5, -23 + Math.sin(i * 2.2) * 2, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(12, -26);
    ctx.rotate(-0.4);
    ctx.fillStyle = coat;
    ctx.beginPath();
    ctx.ellipse(0, -5, 5.5, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(19, -39);
    ctx.rotate(0.24);
    ctx.fillStyle = coat;
    ctx.beginPath();
    ctx.ellipse(0, 0, 8, 5.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e9cd9d';
    ctx.beginPath();
    ctx.ellipse(5, 1.4, 4.2, 3.1, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#4c3a2d';
    ctx.beginPath();
    ctx.arc(9, 1.4, 1.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2e2924';
    ctx.beginPath();
    ctx.arc(3.3, -1.2, 1.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.ellipse(-2.3, -3.9, 4.3, 2.6, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Antlers
    ctx.strokeStyle = '#d9c197';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(18, -43);
    ctx.quadraticCurveTo(15, -50, 17, -57);
    ctx.moveTo(18.5, -47);
    ctx.lineTo(13, -51);
    ctx.moveTo(17, -53);
    ctx.lineTo(22, -58);
    ctx.moveTo(20, -43);
    ctx.quadraticCurveTo(24, -49, 23, -54);
    ctx.stroke();

    ctx.fillStyle = '#6f4c36';
    ctx.beginPath();
    ctx.ellipse(-17, -23, 3.4, 2, -0.5, 0, Math.PI * 2);
    ctx.fill();
    if (animal.gestation > 0) {
      ctx.fillStyle = 'rgba(255, 224, 189, 0.3)';
      ctx.beginPath();
      ctx.ellipse(-6, -18, 8, 5, 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private paintWolfStanding(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean): void {
    const fur = mixColor('#8b98a6', '#65717e', animal.variant * 0.7);
    const light = '#b7c0c6';
    const dark = '#495562';
    const legSwing = moving ? Math.sin(phase * 3.1) * 2.8 : 0;

    ctx.strokeStyle = dark;
    ctx.lineWidth = 2.3;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i += 1) {
      const legX = -9 + i * 6.5;
      const swing = (i % 2 === 0 ? legSwing : -legSwing) * 0.8;
      ctx.beginPath();
      ctx.moveTo(legX, -9);
      ctx.lineTo(legX + swing, -1);
      ctx.stroke();
    }

    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(-14, -17);
    ctx.bezierCurveTo(-25, -20, -26, -11, -15, -10);
    ctx.bezierCurveTo(-22, -8, -20, -2, -12, -7);
    ctx.fill();

    ctx.fillStyle = fur;
    ctx.beginPath();
    ctx.ellipse(-1, -14, 16, 8.5, -0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.ellipse(1, -10, 11, 4.3, -0.05, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = fur;
    ctx.beginPath();
    ctx.arc(13, -17, 7.4, 0, Math.PI * 2);
    ctx.fill();

    // Ears
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(8, -22);
    ctx.lineTo(8, -30);
    ctx.lineTo(13, -24);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(14, -23);
    ctx.lineTo(17, -30);
    ctx.lineTo(19, -22);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#c7a7a0';
    ctx.beginPath();
    ctx.moveTo(9.8, -23.6);
    ctx.lineTo(9.9, -27.5);
    ctx.lineTo(12, -24);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = fur;
    ctx.beginPath();
    ctx.moveTo(18, -19);
    ctx.quadraticCurveTo(27, -18, 27, -14);
    ctx.quadraticCurveTo(24, -11, 17, -13);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#39424b';
    ctx.beginPath();
    ctx.arc(27, -15.2, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e7c676';
    ctx.beginPath();
    ctx.arc(16.1, -18.4, 1.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#222725';
    ctx.beginPath();
    ctx.arc(16.4, -18.4, 0.55, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(240, 244, 238, 0.35)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(20, -13.8);
    ctx.quadraticCurveTo(24, -12, 26, -13.6);
    ctx.stroke();
    if (animal.gestation > 0) {
      ctx.fillStyle = 'rgba(230, 206, 170, 0.28)';
      ctx.beginPath();
      ctx.ellipse(-5, -11, 8, 4.4, 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ── Species painters ─────────────────────────────────────────────
  // Every painter receives the baked pose: normal (idle/walk), calm (sleep and
  // rest) or crouch (stalk and ambush). Coat colours come from ANIMAL_CONFIG.

  private drawRabbitBody(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean, pose: BodyPose): void {
    if (pose === 'calm') this.paintRabbitCalm(ctx, animal);
    else if (pose === 'crouch') this.paintRabbitCrouch(ctx, animal, phase);
    else this.paintRabbitStanding(ctx, animal, phase, moving);
  }

  private paintRabbitCalm(ctx: CanvasRenderingContext2D, animal: Animal): void {
    const cream = mixColor('#f5e8d1', '#d8c7ac', animal.variant * 0.6);
    const shade = '#c9b18f';
    const pink = '#eda6a5';
    fillBlob(ctx, -13, -5, 3.6, 3, 0, '#fbf6e9');
    fillBlob(ctx, -2, -7.5, 12.4, 6.6, -0.05, cream);
    fillBlob(ctx, -1, -4.8, 8.6, 3.8, -0.08, '#efe0c8');
    fillBlob(ctx, -8.5, -4.4, 4.6, 2.9, 0.12, shade);
    fillBlob(ctx, 9, -9.5, 5.9, 5.2, 0.08, cream);
    fillBlob(ctx, 12.2, -7.4, 3.3, 2.5, 0.18, shade);
    ctx.save();
    ctx.translate(6.4, -11.5);
    ctx.rotate(-1.12);
    fillBlob(ctx, 0, -5.4, 2.7, 6.4, -0.12, cream);
    fillBlob(ctx, 0, -5.2, 1.25, 4.4, -0.12, pink);
    ctx.restore();
    ctx.save();
    ctx.translate(10.6, -11);
    ctx.rotate(-0.88);
    fillBlob(ctx, 0, -4.8, 2.4, 5.6, -0.1, cream);
    fillBlob(ctx, 0, -4.6, 1.05, 3.8, -0.1, pink);
    ctx.restore();
    drawClosedEye(ctx, 11.8, -10.4, 1.6, '#5b4a3b');
    fillBlob(ctx, 14.4, -7.4, 1.1, 0.85, 0, '#d5807d');
  }

  private paintRabbitCrouch(ctx: CanvasRenderingContext2D, animal: Animal, phase: number): void {
    const cream = mixColor('#f5e8d1', '#d8c7ac', animal.variant * 0.6);
    const shade = '#c9b18f';
    const pink = '#eda6a5';
    const twitch = Math.sin(phase * 0.9) * 0.06;
    ctx.strokeStyle = 'rgba(117, 88, 60, 0.5)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-5, -4);
    ctx.lineTo(-7, -0.6);
    ctx.moveTo(5, -4);
    ctx.lineTo(7, -0.6);
    ctx.stroke();
    fillBlob(ctx, -1, -6.6, 12.4, 6.2, -0.06, cream);
    fillBlob(ctx, 0, -4.2, 8, 3.4, -0.08, '#efe0c8');
    fillBlob(ctx, -9, -3.6, 4, 2.4, 0.14, shade);
    fillBlob(ctx, 10, -8.4, 5.8, 4.9, 0.12, cream);
    fillBlob(ctx, 13, -6.6, 3.2, 2.3, 0.2, shade);
    ctx.save();
    ctx.translate(8.6, -11);
    ctx.rotate(-0.72 + twitch);
    fillBlob(ctx, 0, -5.2, 2.5, 6.2, -0.12, cream);
    fillBlob(ctx, 0, -5, 1.15, 4.3, -0.12, pink);
    ctx.restore();
    ctx.save();
    ctx.translate(12, -10.4);
    ctx.rotate(-0.52 + twitch);
    fillBlob(ctx, 0, -4.6, 2.2, 5.4, -0.1, cream);
    fillBlob(ctx, 0, -4.4, 0.95, 3.7, -0.1, pink);
    ctx.restore();
    drawEye(ctx, 12.4, -9.2, 1.05);
    fillBlob(ctx, 14.8, -6.4, 1, 0.8, 0, '#d5807d');
  }

  private drawDeerBody(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean, pose: BodyPose): void {
    if (pose === 'calm') this.paintDeerCalm(ctx, animal);
    else if (pose === 'crouch') this.paintDeerCrouch(ctx, animal);
    else this.paintDeerStanding(ctx, animal, phase, moving);
  }

  private paintDeerCalm(ctx: CanvasRenderingContext2D, animal: Animal): void {
    const coat = mixColor('#d4a064', '#b6834e', animal.variant * 0.7);
    const light = '#ead1a5';
    const dark = '#7c5439';
    ctx.strokeStyle = dark;
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i += 1) {
      const legX = -11 + i * 8;
      ctx.beginPath();
      ctx.moveTo(legX, -10);
      ctx.quadraticCurveTo(legX + 1.5, -5, legX + 5, -1);
      ctx.stroke();
      ctx.fillStyle = '#5d4432';
      ctx.beginPath();
      ctx.ellipse(legX + 5.4, -0.9, 1.6, 0.75, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    fillBlob(ctx, -1, -17, 17.5, 9.5, -0.04, coat);
    fillBlob(ctx, 2, -12.6, 11.5, 4.6, -0.04, light);
    for (let i = 0; i < 5; i += 1) fillBlob(ctx, -8 + i * 5, -20 + Math.sin(i * 2.2) * 2, 1.1, 1.1, 0, coat);
    ctx.save();
    ctx.translate(12, -23);
    ctx.rotate(-0.22);
    fillBlob(ctx, 0, -5, 5.6, 11.5, 0, coat);
    ctx.restore();
    ctx.save();
    ctx.translate(19.5, -35);
    ctx.rotate(0.2);
    fillBlob(ctx, 0, 0, 8, 5.4, 0, coat);
    fillBlob(ctx, 5, 1.2, 4.2, 3, 0.1, '#e9cd9d');
    fillBlob(ctx, 9, 1.4, 1.2, 1.2, 0, '#4c3a2d');
    drawClosedEye(ctx, 3.2, -1.4, 1.6, '#3d2f24');
    fillBlob(ctx, -2.3, -3.7, 4.3, 2.5, -0.4, light);
    ctx.restore();
    ctx.strokeStyle = '#d9c197';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(18, -39);
    ctx.quadraticCurveTo(15, -46, 17, -53);
    ctx.moveTo(18.5, -43);
    ctx.lineTo(13, -47);
    ctx.moveTo(17, -49);
    ctx.lineTo(22, -54);
    ctx.moveTo(20, -39);
    ctx.quadraticCurveTo(24, -45, 23, -50);
    ctx.stroke();
    fillBlob(ctx, -18, -20, 3.4, 2, -0.5, '#6f4c36');
  }

  private paintDeerCrouch(ctx: CanvasRenderingContext2D, animal: Animal): void {
    const coat = mixColor('#d4a064', '#b6834e', animal.variant * 0.7);
    const light = '#ead1a5';
    const dark = '#7c5439';
    ctx.strokeStyle = dark;
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i += 1) {
      const legX = -11 + i * 8;
      const swing = (i % 2 === 0 ? 2.4 : -2.4) + animal.variant * 0.4;
      ctx.beginPath();
      ctx.moveTo(legX, -11);
      ctx.quadraticCurveTo(legX - 2, -6, legX + swing, 0);
      ctx.stroke();
      ctx.fillStyle = '#5d4432';
      ctx.beginPath();
      ctx.ellipse(legX + swing - 1.2, -0.4, 1.4, 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    fillBlob(ctx, -1, -16, 17.5, 8.8, -0.03, coat);
    fillBlob(ctx, 2, -11.7, 11.5, 4.3, -0.03, light);
    ctx.save();
    ctx.translate(13, -20);
    ctx.rotate(0.45);
    fillBlob(ctx, 0, -5, 5.4, 11, 0, coat);
    ctx.restore();
    ctx.save();
    ctx.translate(23, -26);
    ctx.rotate(0.15);
    fillBlob(ctx, 0, 0, 8, 5.2, 0, coat);
    fillBlob(ctx, 5, 1.2, 4.2, 2.9, 0.1, '#e9cd9d');
    fillBlob(ctx, 9, 1.4, 1.2, 1.1, 0, '#4c3a2d');
    drawEye(ctx, 3.2, -1.4, 1.3, '#3d2f24');
    fillBlob(ctx, -2.3, -3.7, 4.3, 2.5, -0.4, light);
    ctx.restore();
    ctx.strokeStyle = '#d9c197';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(22, -30);
    ctx.quadraticCurveTo(19, -37, 21, -44);
    ctx.moveTo(22.5, -34);
    ctx.lineTo(17, -38);
    ctx.moveTo(21, -40);
    ctx.lineTo(26, -45);
    ctx.moveTo(24, -30);
    ctx.quadraticCurveTo(28, -36, 27, -41);
    ctx.stroke();
  }

  private drawWolfBody(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean, pose: BodyPose): void {
    if (pose === 'calm') this.paintWolfCalm(ctx, animal);
    else if (pose === 'crouch') this.paintWolfCrouch(ctx, animal);
    else this.paintWolfStanding(ctx, animal, phase, moving);
  }

  private paintWolfCalm(ctx: CanvasRenderingContext2D, animal: Animal): void {
    const fur = mixColor('#8b98a6', '#65717e', animal.variant * 0.7);
    const light = '#b7c0c6';
    const dark = '#495562';
    fillBlob(ctx, -1, -12, 16.5, 9.4, -0.05, fur);
    fillBlob(ctx, 1, -8.4, 11, 4.4, -0.05, light);
    ctx.strokeStyle = dark;
    ctx.lineWidth = 6.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-13, -15);
    ctx.bezierCurveTo(-25, -12, -23, -3, -6, -4);
    ctx.bezierCurveTo(5, -5, 9, -8, 7, -11);
    ctx.stroke();
    fillBlob(ctx, 12, -13, 7.4, 6, 0.1, fur);
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(7, -17);
    ctx.lineTo(6, -24);
    ctx.lineTo(11, -19);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(13, -18);
    ctx.lineTo(16, -24);
    ctx.lineTo(18, -17);
    ctx.closePath();
    ctx.fill();
    fillBlob(ctx, 18.5, -10.6, 3.2, 2.3, 0.1, light);
    fillBlob(ctx, 21, -10.2, 1.15, 0.9, 0, '#39424b');
    drawClosedEye(ctx, 15, -14, 1.7, '#3b444d');
  }

  private paintWolfCrouch(ctx: CanvasRenderingContext2D, animal: Animal): void {
    const fur = mixColor('#8b98a6', '#65717e', animal.variant * 0.7);
    const light = '#b7c0c6';
    const dark = '#495562';
    ctx.strokeStyle = dark;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i += 1) {
      const legX = -9 + i * 6.5;
      const swing = (i % 2 === 0 ? 2 : -2);
      ctx.beginPath();
      ctx.moveTo(legX, -9);
      ctx.quadraticCurveTo(legX - 2.4, -5, legX + swing, -0.6);
      ctx.stroke();
    }
    fillBlob(ctx, -1, -10.5, 16.5, 7.6, -0.04, fur);
    fillBlob(ctx, 1, -7.6, 11, 3.6, -0.04, light);
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(-15, -13);
    ctx.bezierCurveTo(-25, -13, -27, -8, -17, -8);
    ctx.bezierCurveTo(-23, -6, -21, -3, -13, -6);
    ctx.fill();
    fillBlob(ctx, 14, -13.5, 7.2, 6, 0.08, fur);
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(9, -18);
    ctx.lineTo(7.4, -24);
    ctx.lineTo(12.4, -19);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(14.5, -19);
    ctx.lineTo(16.4, -25);
    ctx.lineTo(18.6, -18);
    ctx.closePath();
    ctx.fill();
    fillBlob(ctx, 20, -11.4, 3.2, 2.2, 0.1, light);
    fillBlob(ctx, 22.4, -11, 1.15, 0.85, 0, '#39424b');
    drawEye(ctx, 15.8, -15.2, 1.1, '#e7c676');
    ctx.strokeStyle = 'rgba(240, 244, 238, 0.32)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(21, -11.6);
    ctx.quadraticCurveTo(24, -10.4, 26, -11.4);
    ctx.stroke();
  }

  private drawElephantBody(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean, pose: BodyPose): void {
    const calm = pose === 'calm';
    const crouched = pose === 'crouch';
    const hide = mixColor('#a4b1bd', '#7f8d99', animal.variant * 0.55);
    const shade = '#66737f';
    const light = '#ced7de';
    const tusk = '#f2ead6';
    const legSwing = moving ? Math.sin(phase * 2.1) * 2.4 : 0;
    const drop = calm ? 6 : crouched ? 3 : 0;
    const bodyY = -34 + drop;

    for (let i = 0; i < 4; i += 1) {
      const legX = -22 + i * 14;
      const swing = (i % 2 === 0 ? legSwing : -legSwing) * 0.7;
      if (calm) {
        fillBlob(ctx, legX + 3, -1.8, 5.4, 2.5, 0, shade);
      } else {
        strokeLeg(ctx, legX, bodyY + 10, legX + swing, -1, i < 2 ? shade : hide, 8.4, 0.5);
        fillBlob(ctx, legX + swing, -0.9, 4.2, 1.6, 0, '#dfe4e8');
        ctx.strokeStyle = '#b9c3cb';
        ctx.lineWidth = 0.8;
        for (let n = 0; n < 2; n += 1) {
          ctx.beginPath();
          ctx.moveTo(legX + swing - 1.8 + n * 2.4, -0.4);
          ctx.lineTo(legX + swing - 1.8 + n * 2.4, -2.2);
          ctx.stroke();
        }
      }
    }
    ctx.strokeStyle = shade;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-32, bodyY - 4);
    ctx.quadraticCurveTo(-42, bodyY + 2, -40, bodyY + 12);
    ctx.stroke();
    ctx.strokeStyle = '#4d5862';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(-40, bodyY + 11);
    ctx.lineTo(-40.5, bodyY + 16);
    ctx.stroke();

    fillBlob(ctx, -2, bodyY, 33, 22, -0.03, hide);
    fillBlob(ctx, 1, bodyY + 12, 24, 8.4, 0, light);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-24, bodyY - 12);
    ctx.quadraticCurveTo(-4, bodyY - 24, 22, bodyY - 14);
    ctx.stroke();

    const headX = 29 + (crouched ? 3 : 0);
    const headY = bodyY - 13 + (calm ? 3 : 0);
    ctx.save();
    ctx.translate(headX - 7, headY);
    ctx.rotate(crouched ? 0.55 : 0.3);
    fillBlob(ctx, 0, 0, 15, 19, 0, shade);
    fillBlob(ctx, -1, 2, 11, 14, 0, '#93a1ad');
    ctx.restore();
    fillBlob(ctx, headX, headY, 14.5, 13.5, 0, hide);
    ctx.save();
    ctx.translate(headX - 6, headY + 3);
    ctx.rotate(0.35);
    fillBlob(ctx, 0, 0, 13, 16.5, 0, mixColor('#8e9ca8', '#74818d', 0.4));
    ctx.strokeStyle = 'rgba(90, 104, 116, 0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, 8, 11, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = hide;
    ctx.lineWidth = 8.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(headX + 11, headY + 4);
    ctx.bezierCurveTo(headX + 21, headY + 10, headX + 21, headY + 26, headX + 13, headY + 32 + (calm ? 2 : 0));
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(headX + 13.5, headY + 30);
    ctx.quadraticCurveTo(headX + 10, headY + 36, headX + 15.5, headY + 36);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(90, 104, 116, 0.45)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 3; i += 1) {
      ctx.beginPath();
      ctx.moveTo(headX + 15, headY + 12 + i * 6);
      ctx.lineTo(headX + 20, headY + 14 + i * 6);
      ctx.stroke();
    }
    ctx.strokeStyle = tusk;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(headX + 7, headY + 10);
    ctx.quadraticCurveTo(headX + 14, headY + 15, headX + 13, headY + 22);
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(headX + 3, headY + 11);
    ctx.quadraticCurveTo(headX + 9, headY + 16, headX + 8, headY + 20);
    ctx.stroke();
    if (calm) drawClosedEye(ctx, headX + 5, headY - 3, 2, '#3a444d');
    else drawEye(ctx, headX + 5, headY - 3.5, 1.7);
    if (animal.gestation > 0) fillBlob(ctx, -6, bodyY + 4, 12, 6, 0.1, 'rgba(255, 240, 220, 0.22)');
  }

  private drawTigerBody(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean, pose: BodyPose): void {
    const calm = pose === 'calm';
    const crouched = pose === 'crouch';
    const fur = mixColor('#e08a3c', '#c2762f', animal.variant * 0.55);
    const darker = '#b06a26';
    const cream = '#ffd9a0';
    const stripe = '#3c2b1c';
    const legSwing = moving ? Math.sin(phase * 3) * 2.6 : 0;
    const drop = calm ? 4 : crouched ? 4 : 0;
    const bodyY = -26 + drop;

    ctx.strokeStyle = fur;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-25, bodyY - 5);
    ctx.bezierCurveTo(-36, bodyY - 14, -44, bodyY - 6, -42, bodyY + (calm ? 6 : 2));
    ctx.stroke();
    ctx.strokeStyle = stripe;
    ctx.lineWidth = 1.8;
    for (let i = 0; i < 3; i += 1) {
      const t = 0.3 + i * 0.25;
      ctx.beginPath();
      ctx.moveTo(-27 - t * 12, bodyY - 10 + t * 9);
      ctx.lineTo(-29 - t * 12, bodyY - 4 + t * 9);
      ctx.stroke();
    }
    for (let i = 0; i < 4; i += 1) {
      const legX = -17 + i * 11;
      const swing = (i % 2 === 0 ? legSwing : -legSwing) * 0.8;
      if (calm) {
        fillBlob(ctx, legX + 3, -1.9, 4.6, 2.5, 0, darker);
      } else {
        strokeLeg(ctx, legX, bodyY + 7, legX + swing, -1, i < 2 ? darker : fur, 4.6, 0.8);
        fillBlob(ctx, legX + swing, -0.9, 2.8, 1.3, 0, cream);
      }
    }
    fillBlob(ctx, -1, bodyY, 27, 12, -0.03, fur);
    fillBlob(ctx, 0, bodyY + 6.4, 19, 5.4, 0, cream);
    ctx.strokeStyle = stripe;
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    for (let i = 0; i < 5; i += 1) {
      const sx = -20 + i * 10;
      ctx.beginPath();
      ctx.moveTo(sx, bodyY - 10);
      ctx.quadraticCurveTo(sx + 3, bodyY - 3, sx + 1, bodyY + 5);
      ctx.stroke();
    }
    fillBlob(ctx, -13, bodyY - 6, 7, 5.5, -0.2, 'rgba(120, 74, 30, 0.22)');

    const headX = 30 + (crouched ? 3 : 0);
    const headY = bodyY - 9 + (calm ? 4 : 0);
    fillBlob(ctx, headX, headY, 11.5, 10.2, 0.02, fur);
    ctx.fillStyle = darker;
    ctx.beginPath();
    ctx.arc(headX - 6, headY - 9, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(headX + 4, headY - 10, 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e9b7a2';
    ctx.beginPath();
    ctx.arc(headX - 6, headY - 9, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(headX + 4, headY - 10, 2.2, 0, Math.PI * 2);
    ctx.fill();
    fillBlob(ctx, headX + 7, headY + 2.5, 5.2, 4, 0.1, cream);
    fillBlob(ctx, headX + 9.5, headY + 1.6, 1.8, 1.4, 0, '#5a3a25');
    ctx.strokeStyle = stripe;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(headX - 2, headY - 6);
    ctx.lineTo(headX + 2, headY + 1);
    ctx.moveTo(headX - 8, headY - 2);
    ctx.lineTo(headX - 3, headY + 2);
    ctx.stroke();
    if (calm) drawClosedEye(ctx, headX + 1.5, headY - 2, 1.7, '#3a2a1c');
    else drawEye(ctx, headX + 1.5, headY - 2, 1.35, '#2f2418');
    ctx.strokeStyle = 'rgba(255, 248, 224, 0.5)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(headX + 11, headY + 3);
    ctx.lineTo(headX + 16, headY + 2);
    ctx.moveTo(headX + 11, headY + 4.6);
    ctx.lineTo(headX + 16, headY + 6);
    ctx.stroke();
    if (animal.gestation > 0) fillBlob(ctx, -6, bodyY + 3, 10, 5, 0.1, 'rgba(255, 244, 214, 0.24)');
  }

  private drawBearBody(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean, pose: BodyPose): void {
    const calm = pose === 'calm';
    const crouched = pose === 'crouch';
    const fur = mixColor('#8a5a3b', '#6d4429', animal.variant * 0.6);
    const dark = '#4d2f1e';
    const light = '#b07c4e';
    const legSwing = moving ? Math.sin(phase * 2.6) * 2.4 : 0;
    const drop = calm ? 5 : crouched ? 3 : 0;
    const bodyY = -30 + drop;

    for (let i = 0; i < 4; i += 1) {
      const legX = -18 + i * 12;
      const swing = (i % 2 === 0 ? legSwing : -legSwing) * 0.8;
      if (calm) {
        fillBlob(ctx, legX + 3, -1.9, 5, 2.7, 0, dark);
      } else {
        strokeLeg(ctx, legX, bodyY + 7, legX + swing, -1, i < 2 ? dark : fur, 6.4, 1);
        ctx.strokeStyle = '#e6d6b8';
        ctx.lineWidth = 1;
        for (let n = -1; n <= 1; n += 1) {
          ctx.beginPath();
          ctx.moveTo(legX + swing + n * 1.4, -0.8);
          ctx.lineTo(legX + swing + n * 1.6, -2.6);
          ctx.stroke();
        }
      }
    }
    fillBlob(ctx, -2, bodyY, 26, 16, -0.02, fur);
    fillBlob(ctx, -8, bodyY - 9, 13, 10, -0.2, mixColor('#7a4d31', '#5f3a23', 0.4));
    fillBlob(ctx, 0, bodyY + 7.5, 17, 5.6, 0, light);
    fillBlob(ctx, -27, bodyY - 4, 3.4, 2.8, -0.3, dark);

    const headX = 26 + (crouched ? 2 : 0);
    const headY = bodyY - 9 + (calm ? 6 : 0);
    fillBlob(ctx, headX, headY, 12, 10.6, 0.03, fur);
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.arc(headX - 7, headY - 9, 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(headX + 4, headY - 10, 4.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c49a72';
    ctx.beginPath();
    ctx.arc(headX - 7, headY - 9, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(headX + 4, headY - 10, 2.3, 0, Math.PI * 2);
    ctx.fill();
    fillBlob(ctx, headX + 8, headY + 3, 5.6, 4.2, 0.1, light);
    fillBlob(ctx, headX + 11, headY + 1.6, 2, 1.5, 0, '#2f2118');
    ctx.strokeStyle = '#4a3122';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(headX + 12, headY + 3.6);
    ctx.quadraticCurveTo(headX + 9, headY + 6, headX + 5, headY + 5);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(34, 22, 14, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(headX - 1, headY - 5);
    ctx.lineTo(headX + 5, headY - 4.4);
    ctx.stroke();
    if (calm) drawClosedEye(ctx, headX + 2, headY - 2.5, 1.8, '#3a2a1e');
    else drawEye(ctx, headX + 2, headY - 2.5, 1.3, '#2b2118');
    if (animal.gestation > 0) fillBlob(ctx, -6, bodyY + 3, 11, 5.5, 0.1, 'rgba(255, 236, 210, 0.22)');
  }

  private drawSnakeBody(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean, pose: BodyPose): void {
    const calm = pose === 'calm';
    const crouched = pose === 'crouch';
    const body = mixColor('#7fae5a', '#648c45', animal.variant * 0.5);
    const dark = '#3f5c2c';
    const accent = '#f2e08a';
    const belly = '#d7e3a4';

    if (calm) {
      ctx.strokeStyle = body;
      ctx.lineWidth = 6.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.ellipse(0, -8, 12, 6.4, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = dark;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(0, -8, 12, 6.4, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = body;
      ctx.lineWidth = 5.2;
      ctx.beginPath();
      ctx.ellipse(1, -9.5, 7.4, 4, 0, 0, Math.PI * 2);
      ctx.stroke();
      this.paintSnakeHead(ctx, 12, -12, body, dark, true, false, 0);
      return;
    }

    const twist = moving ? Math.sin(phase * 1.6) : 0;
    for (let i = 0; i <= 10; i += 1) {
      const t = i / 10;
      const x = -28 + t * 50;
      const lift = crouched ? Math.max(0, t - 0.45) * 26 : 0;
      const wave = Math.sin(t * Math.PI * 2.3 + twist * 0.8 + (crouched ? 1.2 : 0)) * (crouched ? 2 : 3.4);
      const y = -7 - lift + wave;
      const radius = 2.7 + Math.sin(t * Math.PI) * 2.7;
      // Dark underlay doubles as the snake's outline.
      fillBlob(ctx, x, y + 0.7, radius + 1, radius * 0.98, 0, 'rgba(47, 74, 38, 0.85)');
      fillBlob(ctx, x, y, radius, radius * 0.92, 0, i % 3 === 0 ? mixColor(body, dark, 0.25) : body);
      if (i % 3 === 1) {
        ctx.fillStyle = rgba(accent, 0.7);
        ctx.beginPath();
        ctx.moveTo(x, y - radius * 0.9);
        ctx.lineTo(x + radius * 0.8, y);
        ctx.lineTo(x, y + radius * 0.9);
        ctx.lineTo(x - radius * 0.8, y);
        ctx.closePath();
        ctx.fill();
      }
      if (i === 4) fillBlob(ctx, x, y + radius * 0.72, radius * 0.72, 1.1, 0, belly);
    }
    const headX = crouched ? 24 : 23;
    const headY = crouched ? -18 : -11;
    this.paintSnakeHead(ctx, headX, headY, body, dark, false, crouched, twist);
  }

  private paintSnakeHead(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    body: string,
    dark: string,
    eyesClosed: boolean,
    aggressive: boolean,
    twist: number,
  ): void {
    if (aggressive) fillBlob(ctx, x - 1, y + 0.4, 7, 4.4, 0.1, 'rgba(63, 92, 44, 0.3)');
    fillBlob(ctx, x, y + 0.5, 6.5, 4.8, 0.08, 'rgba(47, 74, 38, 0.85)');
    fillBlob(ctx, x, y, 5.8, 4.5, 0.08, body);
    fillBlob(ctx, x + 5, y + 0.4, 2.9, 2.4, 0, body);
    ctx.strokeStyle = dark;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x + 1, y + 1.4);
    ctx.lineTo(x + 7, y + 1.1);
    ctx.stroke();
    if (eyesClosed) {
      drawClosedEye(ctx, x - 0.5, y - 1.4, 1.3, dark);
    } else {
      fillBlob(ctx, x - 0.5, y - 1.9, 1.35, 1.35, 0, '#f2e08a');
      fillBlob(ctx, x - 0.5, y - 1.9, 0.48, 1.2, 0, '#1e2418');
    }
    const flick = aggressive ? 1.8 : 0.7 + Math.sin(twist) * 0.3;
    ctx.strokeStyle = '#e46a76';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(x + 7.2, y + 0.8);
    ctx.lineTo(x + 8.4 + flick, y + 0.2);
    ctx.moveTo(x + 7.2, y + 0.8);
    ctx.lineTo(x + 8.4 + flick, y + 1.6);
    ctx.stroke();
  }

  private drawCrocodileBody(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean, pose: BodyPose): void {
    const calm = pose === 'calm';
    const crouched = pose === 'crouch';
    const hide = mixColor('#5f8a5a', '#4c7449', animal.variant * 0.55);
    const dark = '#2f4f33';
    const belly = '#d9e0a3';
    const tailSwing = moving ? Math.sin(phase * 1.8) * 5 : 0;
    const drop = calm ? 2.5 : crouched ? 2 : 0;
    const bodyY = -13 + drop;

    ctx.fillStyle = hide;
    ctx.beginPath();
    ctx.moveTo(-24, bodyY - 5);
    ctx.quadraticCurveTo(-38, bodyY - 3 + tailSwing * 0.4, -48, bodyY + 2 + tailSwing);
    ctx.quadraticCurveTo(-39, bodyY + 5 + tailSwing * 0.4, -24, bodyY + 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = dark;
    for (let i = 0; i < 4; i += 1) {
      const t = i / 4;
      const sx = -28 - t * 16;
      const sy = bodyY - 3 + t * 3 + tailSwing * t;
      ctx.beginPath();
      ctx.moveTo(sx - 2, sy);
      ctx.lineTo(sx, sy - 4);
      ctx.lineTo(sx + 2, sy);
      ctx.closePath();
      ctx.fill();
    }
    for (let i = 0; i < 4; i += 1) {
      const legX = -17 + i * 11;
      const swing = (i % 2 === 0 ? 1 : -1) * (moving ? Math.sin(phase * 2.2) * 1.8 : 0);
      const outward = i < 2 ? -5 : 5;
      strokeLeg(ctx, legX, bodyY + 4, legX + swing + outward, -0.6, dark, 3.4, i < 2 ? -1 : 1);
      ctx.strokeStyle = belly;
      ctx.lineWidth = 0.9;
      for (let n = -1; n <= 1; n += 1) {
        ctx.beginPath();
        ctx.moveTo(legX + swing + outward + n * 1.1, -0.6);
        ctx.lineTo(legX + swing + outward + n * 1.5, -2.2);
        ctx.stroke();
      }
    }
    fillBlob(ctx, -2, bodyY, 29, 8.6, -0.02, hide);
    fillBlob(ctx, -1, bodyY + 5, 22, 3.4, 0, belly);
    ctx.fillStyle = dark;
    for (let i = 0; i < 9; i += 1) {
      const sx = -24 + i * 6;
      const sy = bodyY - 7 + Math.sin(i * 1.4) * 0.8;
      ctx.beginPath();
      ctx.moveTo(sx - 2.6, sy + 2);
      ctx.lineTo(sx, sy - 2.4);
      ctx.lineTo(sx + 2.6, sy + 2);
      ctx.closePath();
      ctx.fill();
    }

    const headX = 27;
    const headY = bodyY - 3 + (crouched ? 1.5 : 0);
    fillBlob(ctx, headX, headY, 10, 6.4, 0.02, hide);
    ctx.fillStyle = hide;
    ctx.beginPath();
    ctx.moveTo(headX + 4, headY - 4.5);
    ctx.quadraticCurveTo(headX + 17, headY - 3, headX + 19, headY + 0.6);
    ctx.lineTo(headX + 18, headY + 3.2);
    ctx.quadraticCurveTo(headX + 12, headY + 4.8, headX + 4, headY + 4.6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = mixColor(hide, belly, 0.4);
    ctx.beginPath();
    ctx.moveTo(headX + 6, headY + 3.4);
    ctx.quadraticCurveTo(headX + 13, headY + 4.4, headX + 18, headY + 3.2);
    ctx.lineTo(headX + 17, headY + 5);
    ctx.quadraticCurveTo(headX + 11, headY + 6, headX + 6, headY + 5.2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f3f0dc';
    for (let i = 0; i < 5; i += 1) {
      const tx = headX + 7 + i * 2.6;
      ctx.beginPath();
      ctx.moveTo(tx, headY + 2.8);
      ctx.lineTo(tx + 0.9, headY + 4.2);
      ctx.lineTo(tx + 1.8, headY + 2.8);
      ctx.closePath();
      ctx.fill();
    }
    fillBlob(ctx, headX + 2, headY - 6.5, 3.6, 2.8, 0, hide);
    if (calm) drawClosedEye(ctx, headX + 2.4, headY - 6.8, 1.5, dark);
    else drawEye(ctx, headX + 2.4, headY - 7, 1.3, '#d8d27a');
    fillBlob(ctx, headX + 17, headY - 1, 0.9, 0.7, 0, dark);
    if (animal.gestation > 0) fillBlob(ctx, -6, bodyY + 2, 10, 4.6, 0.1, 'rgba(248, 255, 210, 0.26)');
  }

  private drawSeedbirdBody(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean, pose: BodyPose): void {
    const calm = pose === 'calm';
    const crouched = pose === 'crouch';
    const body = mixColor('#f2c94c', '#dcb03b', animal.variant * 0.7);
    const dark = '#9a7a1f';
    const accent = '#fff2b8';
    const beak = '#e08a3c';
    const lift = moving ? 2 + Math.abs(Math.sin(phase * 2.6)) * 2.4 : 0;
    const bodyY = -16 - lift;
    const flap = moving ? Math.sin(phase * 3.1) * 0.9 : 0;

    ctx.strokeStyle = dark;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.moveTo(-7, bodyY + 1);
      ctx.lineTo(-13 - Math.abs(i), bodyY + 3 + i * 2.4);
      ctx.stroke();
    }
    if (!moving) {
      ctx.strokeStyle = '#d09a4a';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-1, bodyY + 7);
      ctx.lineTo(-2, -1);
      ctx.moveTo(3, bodyY + 7);
      ctx.lineTo(4, -1);
      ctx.stroke();
      for (const footX of [-2, 4]) {
        ctx.beginPath();
        ctx.moveTo(footX - 2, -0.8);
        ctx.lineTo(footX, 0);
        ctx.lineTo(footX + 2, -0.8);
        ctx.stroke();
      }
    }
    fillBlob(ctx, 0, bodyY, 9, 7.6, -0.08, body);
    fillBlob(ctx, 1, bodyY + 3.4, 6.4, 3.4, 0, accent);
    ctx.save();
    ctx.translate(-1, bodyY - 1);
    ctx.rotate(calm ? -0.15 : crouched ? 0.15 : flap);
    fillBlob(ctx, -1, 1, 8.4, calm ? 4 : 5.2, calm ? 0.2 : -0.1, mixColor(body, dark, 0.35));
    ctx.strokeStyle = dark;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-8, 2);
    ctx.lineTo(6, 1);
    ctx.stroke();
    ctx.restore();

    const headX = calm ? 5 : crouched ? 11 : 9;
    const headY = calm ? bodyY - 2 : crouched ? bodyY + 5 : bodyY - 6;
    fillBlob(ctx, headX, headY, 6.2, 5.6, 0, body);
    ctx.strokeStyle = dark;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(headX - 1, headY - 5);
    ctx.quadraticCurveTo(headX, headY - 9, headX + 3, headY - 8);
    ctx.stroke();
    ctx.fillStyle = beak;
    ctx.beginPath();
    ctx.moveTo(headX + 4.8, headY - 1.6);
    ctx.lineTo(headX + 10, headY + 0.2);
    ctx.lineTo(headX + 4.6, headY + 2);
    ctx.closePath();
    ctx.fill();
    if (calm) drawClosedEye(ctx, headX + 1.6, headY - 1.4, 1.1, '#4b3c1c');
    else drawEye(ctx, headX + 1.6, headY - 1.6, 1.05, '#2a2418');
    if (animal.gestation > 0) fillBlob(ctx, -1, bodyY + 1, 5, 3, 0.1, 'rgba(255, 250, 220, 0.3)');
  }

  private drawHawkBody(ctx: CanvasRenderingContext2D, animal: Animal, phase: number, moving: boolean, pose: BodyPose): void {
    const calm = pose === 'calm';
    const crouched = pose === 'crouch';
    const body = mixColor('#c98f4f', '#a9743a', animal.variant * 0.6);
    const dark = '#6b4423';
    const light = '#f4d9a8';
    const bodyY = -17 + (crouched ? 3 : 0);
    const flap = moving ? Math.sin(phase * 2.8) : 0;

    ctx.fillStyle = mixColor(body, dark, 0.3);
    ctx.beginPath();
    ctx.moveTo(-10, bodyY + 1);
    ctx.lineTo(crouched ? -26 : -22, bodyY - 3 + (crouched ? 4 : 0));
    ctx.lineTo(crouched ? -24 : -19, bodyY + 5);
    ctx.closePath();
    ctx.fill();
    if (!calm && !crouched) {
      ctx.fillStyle = mixColor(body, dark, 0.45);
      ctx.beginPath();
      ctx.moveTo(-4, bodyY - 2);
      ctx.quadraticCurveTo(-16, bodyY - 12 - flap * 4, -30, bodyY - 4 - flap * 8);
      ctx.quadraticCurveTo(-18, bodyY + 2, -4, bodyY + 2);
      ctx.closePath();
      ctx.fill();
    }
    if (!moving || crouched) {
      ctx.strokeStyle = '#c9a256';
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, bodyY + 6);
      ctx.lineTo(-1, -1);
      ctx.moveTo(5, bodyY + 6);
      ctx.lineTo(6, -1);
      ctx.stroke();
      ctx.strokeStyle = '#f0ddb0';
      ctx.lineWidth = 1.1;
      for (let i = 0; i < 3; i += 1) {
        ctx.beginPath();
        ctx.moveTo(-1 + i * 1.6, -0.2);
        ctx.lineTo(-2.4 + i * 1.8, -2.2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(6 + i * 1.4, -0.2);
        ctx.lineTo(6 + i * 1.6, -2.2);
        ctx.stroke();
      }
    }
    fillBlob(ctx, 1, bodyY, 14, 7.6, -0.04, body);
    fillBlob(ctx, 2, bodyY + 3.4, 9.4, 3, 0, light);
    ctx.save();
    ctx.translate(0, bodyY - 1);
    if (calm) {
      ctx.rotate(-0.1);
      fillBlob(ctx, -2, 1.5, 9.6, 4.6, 0.18, mixColor(body, dark, 0.35));
      ctx.strokeStyle = dark;
      ctx.lineWidth = 0.8;
      for (let i = 0; i < 3; i += 1) {
        ctx.beginPath();
        ctx.moveTo(-9 + i * 3, 3.4);
        ctx.lineTo(-1 + i * 3, 3.8);
        ctx.stroke();
      }
    } else if (crouched) {
      ctx.rotate(-0.55);
      ctx.fillStyle = mixColor(body, dark, 0.3);
      ctx.beginPath();
      ctx.moveTo(4, -2);
      ctx.lineTo(-14, -12);
      ctx.lineTo(-18, -2);
      ctx.lineTo(-4, 5);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.rotate(flap * 0.35);
      ctx.fillStyle = mixColor(body, dark, 0.2);
      ctx.beginPath();
      ctx.moveTo(2, -3);
      ctx.quadraticCurveTo(-8, -20 - flap * 8, -24, -18 - flap * 12);
      ctx.quadraticCurveTo(-14, -4, 2, 4);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = dark;
      ctx.lineWidth = 0.8;
      for (let i = 0; i < 4; i += 1) {
        ctx.beginPath();
        ctx.moveTo(-2 - i * 4, -4);
        ctx.lineTo(-8 - i * 4, -12 - flap * 6);
        ctx.stroke();
      }
    }
    ctx.restore();

    const headX = crouched ? 15 : 13;
    const headY = bodyY - 6 + (crouched ? 2 : 0);
    fillBlob(ctx, headX, headY, 7, 6.2, 0, body);
    fillBlob(ctx, headX - 1, headY + 3.4, 5, 2.8, 0, light);
    ctx.strokeStyle = dark;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(headX - 2, headY - 4);
    ctx.lineTo(headX + 4, headY - 3);
    ctx.stroke();
    ctx.fillStyle = '#e5c07a';
    ctx.beginPath();
    ctx.moveTo(headX + 5, headY - 2);
    ctx.quadraticCurveTo(headX + 10, headY - 1, headX + 9, headY + 2.4);
    ctx.quadraticCurveTo(headX + 7, headY + 1.2, headX + 5, headY + 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#4a3623';
    ctx.beginPath();
    ctx.moveTo(headX + 8.4, headY + 2);
    ctx.lineTo(headX + 9, headY + 2.6);
    ctx.lineTo(headX + 8, headY + 2.4);
    ctx.closePath();
    ctx.fill();
    if (calm) drawClosedEye(ctx, headX + 1, headY - 1.4, 1.2, '#4a2f18');
    else drawEye(ctx, headX + 1, headY - 1.4, 1.25, '#f2cf6b');
    if (animal.gestation > 0) fillBlob(ctx, -3, bodyY + 1, 7, 3.4, 0.1, 'rgba(255, 246, 214, 0.28)');
  }

  private drawFire(now: number): void {
    const disaster = this.simulation.disaster;
    if (!disaster || disaster.type !== 'fire') return;
    const ctx = this.ctx;
    const view = this.camera.viewBounds(60);
    const cell = this.simulation.world.cellSize;
    for (const fire of disaster.fireCells) {
      const x = fire.ix * cell + cell / 2;
      const y = fire.iy * cell + cell / 2;
      if (x < view.minX || x > view.maxX || y < view.minY || y > view.maxY) continue;
      const seed = hash2(fire.ix, fire.iy, 91);
      const flicker = 0.84 + Math.sin(now * 8.2 + seed * 14) * 0.12;
      const height = (21 + fire.intensity * 37) * flicker;
      const width = 12 + fire.intensity * 7;

      ctx.fillStyle = 'rgba(31, 25, 20, 0.62)';
      ctx.beginPath();
      ctx.ellipse(x, y + 3, cell * 1.02, cell * 0.66, seed * 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 181, 80, 0.13)';
      ctx.beginPath();
      ctx.ellipse(x, y - 5, width * 3.1, height * 0.95, 0, 0, Math.PI * 2);
      ctx.fill();

      const flameGradient = ctx.createLinearGradient(x, y + 8, x, y - height);
      flameGradient.addColorStop(0, '#e9542a');
      flameGradient.addColorStop(0.5, '#ff9a35');
      flameGradient.addColorStop(1, '#ffe37a');
      ctx.fillStyle = flameGradient;
      ctx.beginPath();
      ctx.moveTo(x - width, y + 4);
      ctx.bezierCurveTo(x - width * 1.3, y - height * 0.35, x - width * 0.25, y - height * 0.66, x + Math.sin(now * 5 + seed) * 4, y - height);
      ctx.bezierCurveTo(x + width * 0.65, y - height * 0.55, x + width * 1.15, y - height * 0.25, x + width, y + 4);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 244, 165, 0.92)';
      ctx.beginPath();
      ctx.moveTo(x - width * 0.4, y + 2);
      ctx.quadraticCurveTo(x - width * 0.1, y - height * 0.4, x + Math.sin(now * 6 + seed * 2) * 2, y - height * 0.54);
      ctx.quadraticCurveTo(x + width * 0.4, y - height * 0.22, x + width * 0.35, y + 2);
      ctx.closePath();
      ctx.fill();

      // A second tongue makes the cluster read as a wildfire rather than separate candles.
      ctx.fillStyle = 'rgba(255, 138, 48, 0.72)';
      ctx.beginPath();
      ctx.moveTo(x + width * 0.6, y + 2);
      ctx.quadraticCurveTo(x + width * 0.95, y - height * 0.35, x + width * 1.1, y - height * 0.56);
      ctx.quadraticCurveTo(x + width * 1.38, y - height * 0.18, x + width * 1.25, y + 2);
      ctx.closePath();
      ctx.fill();

      for (let i = 0; i < 3; i += 1) {
        const p = (now * (0.22 + i * 0.08) + seed + i * 0.5) % 1;
        ctx.fillStyle = `rgba(255, 214, 96, ${0.72 * (1 - p)})`;
        ctx.beginPath();
        ctx.arc(x + Math.sin(now * 2 + seed * 8 + i * 4) * 10, y - 18 - p * 52, 1.4 * (1 - p) + 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 2; i += 1) {
        const smoke = (now * (0.09 + i * 0.04) + seed + i * 0.4) % 1;
        ctx.fillStyle = `rgba(65, 66, 60, ${0.15 * (1 - smoke)})`;
        ctx.beginPath();
        ctx.ellipse(
          x + Math.sin(now * 0.7 + seed * 7 + i * 2) * (8 + i * 5),
          y - height - 10 - smoke * (44 + i * 12),
          11 + smoke * 20,
          6 + smoke * 11,
          0.2,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }
  }

  /**
   * Landslide: expanding dust rings, tumbling debris and a fresh rubble field
   * around the impact point. All motion derives from `disaster.elapsed`, so the
   * burst reads as a one-shot event and needs no particle bookkeeping.
   */
  private drawLandslide(): void {
    const disaster = this.simulation.disaster;
    if (!disaster || disaster.type !== 'landslide') return;
    const progress = clamp(disaster.elapsed / BALANCE.landslideDuration, 0, 1);
    const remaining = 1 - progress;
    const radius = Math.max(50, disaster.radius);
    const ctx = this.ctx;
    const view = this.camera.viewBounds(radius + 80);
    const sx = disaster.startX;
    const sy = disaster.startY;
    if (sx < view.minX || sx > view.maxX || sy < view.minY || sy > view.maxY) return;
    ctx.save();
    for (let i = 0; i < 3; i += 1) {
      const p = clamp(progress * 1.5 - i * 0.16, 0, 1);
      if (p <= 0.02 || p >= 1) continue;
      const ring = 20 + p * radius * 0.95;
      ctx.strokeStyle = `rgba(198, 178, 144, ${0.32 * (1 - p) * (0.6 + disaster.severity)})`;
      ctx.lineWidth = 7 + p * 28;
      ctx.beginPath();
      ctx.ellipse(sx, sy, ring, ring * 0.62, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = 0; i < 16; i += 1) {
      const seed = hash2(i, 5, 21);
      const angle = seed * Math.PI * 2;
      const travel = clamp(progress * 1.35, 0, 1);
      const distance = radius * (0.15 + seed * 0.85) * travel;
      const size = (12 + seed * 24) * (0.7 + progress * 0.8);
      ctx.fillStyle = `rgba(203, 184, 152, ${0.34 * remaining * (0.5 + seed)})`;
      ctx.beginPath();
      ctx.ellipse(
        sx + Math.cos(angle) * distance,
        sy + Math.sin(angle) * distance * 0.6 - progress * (6 + seed * 18),
        size,
        size * 0.68,
        angle,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    for (let i = 0; i < 14; i += 1) {
      const seed = hash2(i, 11, 33);
      const angle = seed * Math.PI * 2;
      const travel = clamp(progress * 1.7, 0, 1);
      const distance = radius * (0.2 + seed * 0.9) * travel;
      const px = sx + Math.cos(angle) * distance;
      const py = sy + Math.sin(angle) * distance * 0.6 - Math.sin(travel * Math.PI) * (12 + seed * 26);
      const size = 2.5 + seed * 5;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(angle + progress * 3);
      ctx.fillStyle = `rgba(112, 112, 104, ${0.8 * remaining})`;
      ctx.fillRect(-size / 2, -size / 2, size, size * 0.8);
      ctx.fillStyle = `rgba(206, 204, 188, ${0.5 * remaining})`;
      ctx.fillRect(-size / 2, -size / 2, size, size * 0.24);
      ctx.restore();
    }
    ctx.fillStyle = `rgba(124, 108, 82, ${0.3 * remaining})`;
    ctx.beginPath();
    ctx.ellipse(sx, sy, radius * 0.55, radius * 0.32, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** Earthquake dust: slow ground haze around the epicentre, on top of the scar cracks. */
  private drawEarthquakeDust(now: number): void {
    const disaster = this.simulation.disaster;
    if (!disaster || disaster.type !== 'earthquake') return;
    const intensity = clamp(disaster.remaining / BALANCE.earthquakeDuration, 0, 1);
    if (intensity <= 0.01) return;
    const radius = Math.max(50, disaster.radius);
    const view = this.camera.viewBounds(radius + 80);
    if (
      disaster.startX + radius < view.minX ||
      disaster.startX - radius > view.maxX ||
      disaster.startY + radius * 0.7 < view.minY ||
      disaster.startY - radius * 0.7 > view.maxY
    ) {
      return;
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = `rgba(122, 104, 78, ${0.16 * intensity})`;
    ctx.beginPath();
    ctx.ellipse(disaster.startX, disaster.startY, radius * 0.7, radius * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(198, 182, 150, ${0.24 * intensity})`;
    ctx.lineWidth = 2.4;
    for (let ring = 1; ring <= 2; ring += 1) {
      ctx.beginPath();
      ctx.ellipse(disaster.startX, disaster.startY, radius * 0.34 * ring, radius * 0.22 * ring, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = 0; i < 32; i += 1) {
      const seed = hash2(i, 19, 17);
      const angle = seed * Math.PI * 2;
      const distance = (0.2 + hash2(i, 3, 2) * 0.8) * radius;
      const rise = mod(now * 0.3 + seed, 1);
      const size = (6 + seed * 14) * (0.7 + rise * 0.8);
      ctx.fillStyle = `rgba(206, 190, 158, ${0.34 * (1 - rise) * intensity})`;
      ctx.beginPath();
      ctx.ellipse(
        disaster.startX + Math.cos(angle) * distance + Math.sin(now * 0.8 + i) * 4,
        disaster.startY + Math.sin(angle) * distance * 0.6 - rise * 30,
        size,
        size * 0.66,
        angle,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
  }

  private drawEffects(now: number): void {
    const ctx = this.ctx;
    for (const effect of this.simulation.effects) {
      const p = clamp(1 - effect.life / effect.maxLife, 0, 1);
      const alpha = clamp(effect.life / effect.maxLife, 0, 1);
      const x = effect.x;
      const y = effect.y;
      ctx.save();
      ctx.globalAlpha = alpha;
      if (effect.kind === 'birth' || effect.kind === 'mate') {
        for (let i = 0; i < 3; i += 1) {
          const drift = Math.sin(now * 2 + i * 2.4) * (5 + i * 3);
          drawHeart(ctx, x + drift, y - 8 - p * (24 + i * 8), 3.2 + i * 0.5, effect.color ?? '#ffb0bd', alpha * (1 - p * 0.4));
        }
      } else if (effect.kind === 'death') {
        for (let i = 0; i < 3; i += 1) {
          ctx.fillStyle = i === 0 ? 'rgba(113, 118, 103, 0.22)' : 'rgba(205, 210, 187, 0.18)';
          ctx.beginPath();
          ctx.arc(x + Math.sin(now * 1.1 + i * 2) * 7, y - p * 26 - i * 4, 5 + p * 9 + i * 2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (effect.kind === 'hunt') {
        ctx.strokeStyle = effect.color ?? '#e47b62';
        ctx.lineWidth = 1.8;
        for (let i = 0; i < 6; i += 1) {
          const angle = (i / 6) * Math.PI * 2 + 0.3;
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(angle) * 7, y - 6 + Math.sin(angle) * 5);
          ctx.lineTo(x + Math.cos(angle) * (14 + p * 13), y - 6 + Math.sin(angle) * (9 + p * 9));
          ctx.stroke();
        }
      } else if (effect.kind === 'eat') {
        for (let i = 0; i < 3; i += 1) {
          ctx.fillStyle = effect.color ?? '#b9da72';
          ctx.beginPath();
          ctx.arc(x + Math.sin(i * 2.1 + now) * 5, y - p * 15 - i * 3, 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (effect.kind === 'warning') {
        ctx.fillStyle = effect.color ?? '#ffc466';
        ctx.beginPath();
        ctx.arc(x, y - p * 15, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#4f3c28';
        ctx.fillRect(x - 0.75, y - p * 15 - 3, 1.5, 4);
        ctx.beginPath();
        ctx.arc(x, y - p * 15 + 2.2, 0.75, 0, Math.PI * 2);
        ctx.fill();
      } else if (effect.kind === 'remove' || effect.kind === 'place' || effect.kind === 'nature') {
        ctx.strokeStyle = effect.color ?? '#f5e8b0';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(x, y - 3, 4 + p * 23, 0, Math.PI * 2);
        ctx.stroke();
        if (effect.kind !== 'remove') {
          for (let i = 0; i < 4; i += 1) {
            const angle = (i / 4) * Math.PI * 2 + 0.7;
            ctx.fillStyle = effect.color ?? '#f5e8b0';
            ctx.beginPath();
            ctx.arc(x + Math.cos(angle) * (8 + p * 20), y - 3 + Math.sin(angle) * (6 + p * 12) - p * 10, 1.3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      ctx.restore();
    }
  }

  private drawDrought(now: number, calendar: CalendarInfo): void {
    const disaster = this.simulation.disaster;
    if (!disaster || disaster.type !== 'drought') return;
    const ctx = this.ctx;
    const intensity = clamp(disaster.elapsed / 0.25, 0, 1);
    if (!this.crackCanvas) this.crackCanvas = createCrackCanvas(this.simulation.world);
    ctx.save();
    ctx.globalAlpha = 0.35 + intensity * 0.65;
    ctx.drawImage(this.crackCanvas, 0, 0);
    ctx.restore();
    this.setScreenTransform();
    const overlay = ctx.createLinearGradient(0, 0, this.width * 0.2, this.height);
    overlay.addColorStop(0, `rgba(237, 177, 76, ${0.17 * intensity})`);
    overlay.addColorStop(0.55, `rgba(226, 175, 88, ${0.1 * intensity})`);
    overlay.addColorStop(1, `rgba(190, 116, 46, ${0.07 * intensity})`);
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, this.width, this.height);
    for (let i = 0; i < 18; i += 1) {
      const seed = hash2(i, 71, 9);
      const x = (seed * this.width + now * (9 + seed * 14)) % (this.width + 40) - 20;
      const y = (hash2(i, 43, 2) * this.height + now * 5) % (this.height + 20);
      ctx.fillStyle = `rgba(255, 231, 175, ${0.1 + Math.sin(now * 1.3 + i) * 0.05})`;
      ctx.beginPath();
      ctx.ellipse(x, y, 2 + seed * 5, 0.8 + seed, -0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    this.setWorldTransform();
    void calendar;
  }

  /** Heatwave: warm wavy shimmer bands over a sunkissed wash. */
  private drawHeat(now: number): void {
    const disaster = this.simulation.disaster;
    if (!disaster || disaster.type !== 'heat') return;
    const intensity = clamp(disaster.remaining / BALANCE.heatDuration, 0, 1) * (0.55 + disaster.severity * 0.45);
    if (intensity <= 0.01) return;
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    ctx.save();
    const warm = ctx.createLinearGradient(0, h, 0, 0);
    warm.addColorStop(0, `rgba(255, 150, 60, ${0.18 * intensity})`);
    warm.addColorStop(0.5, `rgba(255, 194, 92, ${0.1 * intensity})`);
    warm.addColorStop(1, `rgba(255, 228, 154, ${0.04 * intensity})`);
    ctx.fillStyle = warm;
    ctx.fillRect(0, 0, w, h);
    const bands = w < 700 ? 5 : 8;
    for (let i = 0; i < bands; i += 1) {
      const seed = hash2(i, 7, 4);
      const baseY = mod(seed * h + now * (14 + seed * 18), h + 90) - 45;
      const amplitude = 3 + seed * 7;
      ctx.strokeStyle = `rgba(255, 238, 192, ${(0.09 + seed * 0.08) * intensity})`;
      ctx.lineWidth = 5 + seed * 14;
      ctx.beginPath();
      for (let x = -20; x <= w + 20; x += 36) {
        const y =
          baseY +
          Math.sin(x * 0.018 + now * (1.6 + seed) + i) * amplitude +
          Math.sin(x * 0.05 - now * 1.1) * amplitude * 0.4;
        if (x === -20) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Cold snap: blue frost vignette with drifting snow driven by the wind. */
  private drawCold(now: number): void {
    const disaster = this.simulation.disaster;
    if (!disaster || disaster.type !== 'cold') return;
    const intensity = clamp(disaster.remaining / BALANCE.coldDuration, 0, 1);
    if (intensity <= 0.01) return;
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const wind = this.simulation.wind;
    const driftX = Math.cos(wind.angle) * (16 + wind.strength * 46);
    const driftY = 34 + Math.sin(wind.angle) * 12;
    ctx.save();
    const vignette = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.22, w / 2, h / 2, Math.max(w, h) * 0.74);
    vignette.addColorStop(0, 'rgba(170, 214, 255, 0)');
    vignette.addColorStop(0.62, `rgba(164, 208, 246, ${0.16 * intensity})`);
    vignette.addColorStop(1, `rgba(120, 174, 226, ${0.42 * intensity})`);
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
    const count = Math.round((w < 700 ? 52 : 88) * (0.5 + intensity * 0.5));
    ctx.fillStyle = `rgba(244, 252, 255, ${0.4 + intensity * 0.35})`;
    ctx.beginPath();
    for (let i = 0; i < count; i += 1) {
      const seed = hash2(i, 61, 13);
      const speed = 0.35 + seed * 0.8;
      const x = mod(hash2(i, 7, 2) * (w + 40) + driftX * now * speed, w + 40) - 20;
      const y = mod(hash2(i, 17, 5) * (h + 40) + driftY * now * speed, h + 40) - 20;
      const radius = 1 + seed * 2.1;
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
    ctx.fill();
    // Frost fringes at the upper and lower edges.
    ctx.strokeStyle = `rgba(226, 244, 255, ${0.2 * intensity})`;
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 6; i += 1) {
      const fx = ((i + 0.5) / 6) * w;
      const length = 14 + (i % 3) * 9;
      ctx.beginPath();
      ctx.moveTo(fx - 8, 0);
      ctx.lineTo(fx, length);
      ctx.lineTo(fx + 8, 0);
      ctx.moveTo(fx - 10, h);
      ctx.lineTo(fx, h - length);
      ctx.lineTo(fx + 10, h);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Wind-driven seeds, leaves and motes. Positions are pure functions of the
   * wind vector and time, so the count is fixed and no particle arrays grow.
   */
  private drawWindMotes(now: number): void {
    const wind = this.simulation.wind;
    const strength = clamp(wind.strength, 0, 1);
    if (strength < 0.06) return;
    const breezy = this.simulation.weather === 'wind';
    const base = this.width < 700 ? 18 : 32;
    const count = Math.round(base * (0.45 + strength) * (breezy ? 1.55 : 1));
    const dirX = Math.cos(wind.angle);
    const dirY = Math.sin(wind.angle);
    const speed = 24 + strength * 118;
    const w = this.width;
    const h = this.height;
    const spanX = w + 80;
    const spanY = h + 80;
    const ctx = this.ctx;
    ctx.save();
    // Fine motes are batched into a single path.
    ctx.fillStyle = `rgba(255, 248, 214, ${0.1 + strength * 0.16})`;
    ctx.beginPath();
    for (let i = 0; i < count; i += 1) {
      if (i % 5 >= 3) continue;
      const seed = hash2(i, 23, 5);
      const x = mod(seed * spanX + dirX * now * speed * (0.7 + seed), spanX) - 40;
      const y = mod(hash2(i, 71, 8) * spanY + dirY * now * speed * 0.8 + Math.sin(now * 1.4 + i) * 10, spanY) - 40;
      const radius = 0.7 + seed * 1.5;
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
    ctx.fill();
    // Seeds and leaves rotate with the wind.
    for (let i = 0; i < count; i += 1) {
      const kind = i % 5;
      if (kind < 3) continue;
      const seed = hash2(i, 23, 5);
      const x = mod(seed * spanX + dirX * now * speed * (0.7 + seed), spanX) - 40;
      const y = mod(hash2(i, 71, 8) * spanY + dirY * now * speed * 0.8 + Math.sin(now * 1.4 + i) * 10, spanY) - 40;
      const alpha = 0.12 + seed * 0.24;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(wind.angle + now * 1.1 + i * 0.7);
      if (kind === 3) {
        ctx.fillStyle = `rgba(238, 214, 148, ${alpha + 0.08})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, 2.6 + seed * 2, 1.1 + seed * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(255, 255, 255, ${alpha * 0.7})`;
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(-2, 0);
        ctx.lineTo(3, 0);
        ctx.stroke();
      } else {
        ctx.fillStyle = i % 10 === 4 ? `rgba(242, 190, 92, ${alpha + 0.06})` : `rgba(130, 185, 101, ${alpha + 0.06})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, 4 + seed * 4, 1.4 + seed * 1.3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  private drawAmbient(now: number, calendar: CalendarInfo): void {
    const ctx = this.ctx;
    const weather = this.simulation.weather;
    if (!calendar.isNight && weather !== 'rain' && weather !== 'fog') {
      // A few distant birds crossing the island sky.
      ctx.strokeStyle = 'rgba(46, 79, 74, 0.28)';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 3; i += 1) {
        const speed = 8 + i * 2.5;
        const x = ((now * speed + i * 420) % (this.width + 260)) - 130;
        const y = this.height * 0.19 + i * 26 + Math.sin(now * 0.7 + i) * 8;
        const flap = Math.sin(now * 6 + i * 1.7) * 2.5;
        ctx.beginPath();
        ctx.moveTo(x - 5, y + flap);
        ctx.quadraticCurveTo(x - 1, y - 2 + flap, x, y);
        ctx.quadraticCurveTo(x + 1, y - 2 + flap, x + 5, y + flap);
        ctx.stroke();
      }
    }
    if (!calendar.isNight) {
      const motes = this.width < 700 ? 10 : 16;
      ctx.fillStyle = 'rgba(255, 248, 190, 0.11)';
      ctx.beginPath();
      for (let i = 0; i < motes; i += 1) {
        const seed = hash2(i, 13, 4);
        const x = ((seed * this.width + now * (3 + seed * 5)) % (this.width + 20)) - 10;
        const y = (hash2(i, 29, 7) * this.height + Math.sin(now * 0.3 + i) * 22 + now * 4) % (this.height + 20);
        const radius = 0.9 + seed * 1.4;
        ctx.moveTo(x + radius, y);
        ctx.arc(x, y, radius, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }

  private drawWeather(now: number, calendar: CalendarInfo): void {
    const ctx = this.ctx;
    const weather = this.simulation.weather;
    if (weather === 'clear') return;

    if (weather === 'rain') {
      ctx.fillStyle = 'rgba(30, 67, 88, 0.16)';
      ctx.fillRect(0, 0, this.width, this.height);
      const count = Math.round(clamp((this.width * this.height) / 6800, 70, 190));
      ctx.strokeStyle = 'rgba(215, 244, 249, 0.34)';
      ctx.lineWidth = 1.1;
      ctx.lineCap = 'round';
      for (let i = 0; i < count; i += 1) {
        const seed = hash2(i * 3, 17, 2);
        const speed = 0.7 + seed * 0.7;
        const x = ((hash2(i, 5, 8) * 1.25 + now * 0.03) % 1.25 - 0.12) * this.width;
        const y = ((hash2(i, 11, 4) + now * speed) % 1.16) * (this.height + 80) - 40;
        const length = 12 + seed * 18;
        ctx.globalAlpha = 0.3 + seed * 0.35;
        ctx.beginPath();
        ctx.moveTo(x + 5, y);
        ctx.lineTo(x - 3, y + length);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      return;
    }

    if (weather === 'fog') {
      ctx.fillStyle = 'rgba(226, 241, 237, 0.1)';
      ctx.fillRect(0, 0, this.width, this.height);
      for (let i = 0; i < 5; i += 1) {
        const x = ((now * (4 + i * 1.7) + i * 370) % (this.width + 500)) - 250;
        const y = this.height * (0.22 + i * 0.14) + Math.sin(now * 0.12 + i * 2) * 30;
        const radius = 180 + i * 65;
        const gradient = ctx.createRadialGradient(x, y, 10, x, y, radius);
        gradient.addColorStop(0, `rgba(245, 252, 247, ${0.13 - i * 0.012})`);
        gradient.addColorStop(0.6, 'rgba(236, 248, 244, 0.06)');
        gradient.addColorStop(1, 'rgba(236, 248, 244, 0)');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.ellipse(x, y, radius * 1.5, radius * 0.55, 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    // Wind: the leaves and seed motes are drawn by drawWindMotes with the live
    // wind vector; keep only the warm/cool haze band here.
    const haze = ctx.createLinearGradient(0, 0, this.width, this.height);
    haze.addColorStop(0, 'rgba(255, 248, 210, 0.04)');
    haze.addColorStop(1, 'rgba(47, 123, 126, 0.03)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, this.width, this.height);
    void calendar;
  }

  private drawDayNight(calendar: CalendarInfo): void {
    const ctx = this.ctx;
    const hour = calendar.hour + calendar.minute / 60;
    let night = 0;
    if (hour >= 20 || hour < 5.5) night = 0.48;
    else if (hour < 7.5) night = ((7.5 - hour) / 2) * 0.48;
    else if (hour > 18) night = ((hour - 18) / 2) * 0.48;
    if (this.simulation.weather === 'rain') night = Math.max(night, 0.1);
    if (night > 0.01) {
      ctx.fillStyle = `rgba(17, 35, 64, ${night})`;
      ctx.fillRect(0, 0, this.width, this.height);
      const moon = ctx.createRadialGradient(this.width * 0.82, this.height * 0.13, 4, this.width * 0.82, this.height * 0.13, 150);
      moon.addColorStop(0, `rgba(210, 235, 230, ${0.09 * night * 2})`);
      moon.addColorStop(1, 'rgba(210, 235, 230, 0)');
      ctx.fillStyle = moon;
      ctx.fillRect(0, 0, this.width, this.height);
    }
    const season = SEASONS[calendar.season];
    ctx.fillStyle = rgba(season.tint, 0.032);
    ctx.fillRect(0, 0, this.width, this.height);
  }

  private drawFireflies(now: number, calendar: CalendarInfo): void {
    const hour = calendar.hour + calendar.minute / 60;
    const isDark = hour >= 20 || hour < 5.5;
    if (!isDark) return;
    const ctx = this.ctx;
    for (let i = 0; i < this.fireflies.length; i += 1) {
      const point = this.fireflies[i];
      if (!point) continue;
      const sx = (point.x - this.camera.x) * this.camera.zoom + this.width / 2 + Math.sin(now * 0.7 + i) * 8;
      const sy = (point.y - this.camera.y) * this.camera.zoom + this.height / 2 + Math.cos(now * 0.6 + i * 1.7) * 6;
      if (sx < -20 || sy < -20 || sx > this.width + 20 || sy > this.height + 20) continue;
      const pulse = (Math.sin(now * 2 + i * 2.4) + 1) / 2;
      const alpha = 0.18 + pulse * 0.55;
      const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, 10);
      glow.addColorStop(0, `rgba(255, 241, 142, ${alpha})`);
      glow.addColorStop(1, 'rgba(255, 241, 142, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(sx, sy, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255, 252, 194, ${alpha + 0.2})`;
      ctx.beginPath();
      ctx.arc(sx, sy, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawCursor(): void {
    if (!this.pointer.active) return;
    if (this.activeTool === 'pan') return;
    const ctx = this.ctx;
    const x = this.pointer.screenX;
    const y = this.pointer.screenY;
    if (this.activeTool === 'cull') {
      this.drawCullPreview(x, y);
      return;
    }
    const isErase = this.activeTool === 'erase';
    const color = isErase ? '#f07167' : this.speciesColor(this.activeTool);
    ctx.save();
    ctx.strokeStyle = rgba(color, 0.9);
    ctx.fillStyle = rgba(color, 0.12);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(x, y, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = rgba(color, 0.9);
    ctx.beginPath();
    ctx.arc(x, y, 2, 0, Math.PI * 2);
    ctx.fill();
    if (isErase) {
      ctx.strokeStyle = 'rgba(255, 242, 233, 0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - 6, y - 6);
      ctx.lineTo(x + 6, y + 6);
      ctx.moveTo(x + 6, y - 6);
      ctx.lineTo(x - 6, y + 6);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** World-space cull radius preview: dashed ring, soft fill and a small cross. */
  private drawCullPreview(x: number, y: number): void {
    const ctx = this.ctx;
    const radius = Math.max(12, this.cullRadius * this.camera.zoom);
    ctx.save();
    const glow = ctx.createRadialGradient(x, y, radius * 0.2, x, y, radius);
    glow.addColorStop(0, 'rgba(255, 170, 96, 0.05)');
    glow.addColorStop(0.72, 'rgba(255, 148, 84, 0.12)');
    glow.addColorStop(1, 'rgba(255, 128, 72, 0.02)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 146, 82, 0.92)';
    ctx.lineWidth = 1.7;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = 'rgba(255, 210, 160, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.55, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255, 246, 232, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x - 5, y);
    ctx.lineTo(x + 5, y);
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y + 5);
    ctx.stroke();
    ctx.restore();
  }

  private speciesColor(tool: ToolId): string {
    if (tool === 'erase' || tool === 'pan' || tool === 'inspect' || tool === 'cull') return '#ffffff';
    return SPECIES_CONFIG[tool].accent;
  }

  getHoverScreenPosition(organism: { x: number; y: number }): { x: number; y: number } {
    return this.camera.worldToScreen(organism.x, organism.y);
  }

  getPlantAtScreenPosition(x: number, y: number): { x: number; y: number } {
    return this.camera.screenToWorld(x, y);
  }

  getSpeciesConfig(species: SpeciesId): { label: string; color: string } {
    if (isPlantSpecies(species)) return PLANT_CONFIG[species];
    return ANIMAL_CONFIG[species];
  }

  getMaxPopulationNote(): string {
    return `${BALANCE.maxPlants} plant capacity · ${BALANCE.maxAnimals} animal capacity`;
  }
}
