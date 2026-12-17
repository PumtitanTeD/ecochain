import { clamp, damp } from '../game/random';

export interface CameraBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export class Camera {
  x = 1000;
  y = 695;
  zoom = 0.62;
  targetX = 1000;
  targetY = 695;
  targetZoom = 0.62;
  viewportWidth = 1280;
  viewportHeight = 720;
  readonly minZoom = 0.16;
  readonly maxZoom = 2.8;
  readonly bounds: CameraBounds = { minX: 170, minY: 130, maxX: 1830, maxY: 1270 };

  setViewport(width: number, height: number): void {
    this.viewportWidth = Math.max(1, width);
    this.viewportHeight = Math.max(1, height);
    this.clamp();
  }

  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return {
      x: (wx - this.x) * this.zoom + this.viewportWidth / 2,
      y: (wy - this.y) * this.zoom + this.viewportHeight / 2,
    };
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: (sx - this.viewportWidth / 2) / this.zoom + this.x,
      y: (sy - this.viewportHeight / 2) / this.zoom + this.y,
    };
  }

  viewBounds(padding = 0): CameraBounds {
    const halfW = this.viewportWidth / (2 * this.zoom);
    const halfH = this.viewportHeight / (2 * this.zoom);
    return {
      minX: this.x - halfW - padding,
      minY: this.y - halfH - padding,
      maxX: this.x + halfW + padding,
      maxY: this.y + halfH + padding,
    };
  }

  update(dt: number): void {
    const lambda = 13;
    const nextX = damp(this.x, this.targetX, lambda, dt);
    const nextY = damp(this.y, this.targetY, lambda, dt);
    const nextZoom = damp(this.zoom, this.targetZoom, lambda, dt);
    this.x = nextX;
    this.y = nextY;
    this.zoom = nextZoom;
    if (Math.abs(this.targetX - this.x) < 0.01) this.x = this.targetX;
    if (Math.abs(this.targetY - this.y) < 0.01) this.y = this.targetY;
    if (Math.abs(this.targetZoom - this.zoom) < 0.0001) this.zoom = this.targetZoom;
    this.clampTarget();
  }

  setCenter(x: number, y: number, immediate = false): void {
    this.targetX = x;
    this.targetY = y;
    if (immediate) {
      this.x = x;
      this.y = y;
    }
    this.clampTarget();
  }

  panByScreen(dx: number, dy: number): void {
    this.targetX -= dx / this.zoom;
    this.targetY -= dy / this.zoom;
    this.x -= dx / this.zoom;
    this.y -= dy / this.zoom;
    this.clampTarget(true);
  }

  zoomBy(factor: number, screenX?: number, screenY?: number): void {
    const sx = screenX ?? this.viewportWidth / 2;
    const sy = screenY ?? this.viewportHeight / 2;
    const before = this.screenToWorld(sx, sy);
    const nextZoom = clamp(this.targetZoom * factor, this.minZoom, this.maxZoom);
    if (Math.abs(nextZoom - this.targetZoom) < 0.0001) return;
    this.targetZoom = nextZoom;
    this.zoom = nextZoom;
    const after = this.screenToWorld(sx, sy);
    this.targetX += before.x - after.x;
    this.targetY += before.y - after.y;
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.clampTarget(true);
  }

  fitToIsland(padding = 110, maxZoom = 1.1): void {
    const width = this.bounds.maxX - this.bounds.minX + padding * 2;
    const height = this.bounds.maxY - this.bounds.minY + padding * 2;
    const fit = Math.min(this.viewportWidth / width, this.viewportHeight / height, maxZoom);
    this.targetZoom = clamp(fit, this.minZoom, this.maxZoom);
    this.zoom = this.targetZoom;
    this.targetX = (this.bounds.minX + this.bounds.maxX) / 2;
    this.targetY = (this.bounds.minY + this.bounds.maxY) / 2 - 12;
    this.x = this.targetX;
    this.y = this.targetY;
    this.clampTarget(true);
  }

  initialView(padding = 100): void {
    const isNarrow = this.viewportWidth < 680;
    if (isNarrow) {
      this.targetZoom = clamp(this.viewportWidth / 920, 0.33, 0.52);
      this.zoom = this.targetZoom;
      this.targetX = 1015;
      this.targetY = 735;
      this.x = this.targetX;
      this.y = this.targetY;
      this.clampTarget(true);
    } else {
      this.fitToIsland(padding, 0.9);
    }
  }

  private clamp(): void {
    this.x = clamp(this.x, 0, 2000);
    this.y = clamp(this.y, 0, 1400);
    this.zoom = clamp(this.zoom, this.minZoom, this.maxZoom);
  }

  private clampTarget(apply = false): void {
    const halfW = this.viewportWidth / (2 * this.targetZoom);
    const halfH = this.viewportHeight / (2 * this.targetZoom);
    const minX = Math.min(this.bounds.minX + 80, halfW);
    const maxX = Math.max(this.bounds.maxX - 80, 2000 - halfW);
    const minY = Math.min(this.bounds.minY + 70, halfH);
    const maxY = Math.max(this.bounds.maxY - 70, 1400 - halfH);
    this.targetX = clamp(this.targetX, minX, maxX);
    this.targetY = clamp(this.targetY, minY, maxY);
    if (apply) {
      this.x = this.targetX;
      this.y = this.targetY;
    }
  }

  focus(x: number, y: number, zoom = 0.9): void {
    this.targetX = x;
    this.targetY = y;
    this.targetZoom = clamp(zoom, this.minZoom, this.maxZoom);
    this.clampTarget();
  }
}
