import type { OrganismInfo, Simulation } from './simulation';
import type { SpeciesId, ToolId } from './types';
import { clamp } from './random';
import type { Camera } from '../render/camera';
import type { PointerState, Renderer } from '../render/renderer';

export interface InputCallbacks {
  onPlace: (species: SpeciesId, x: number, y: number) => void;
  onErase: (x: number, y: number) => void;
  onCull: (x: number, y: number) => void;
  onInspect: (info: OrganismInfo | null, screenX: number, screenY: number) => void;
  onPick: (info: OrganismInfo | null) => void;
  onRequestTool: (tool: ToolId) => void;
  onTogglePause: () => void;
  onSpeedChange: (speed: number) => void;
  onFitIsland: () => void;
}

interface TrackedPointer {
  x: number;
  y: number;
  pointerType: string;
}

type InteractionMode = 'idle' | 'pan' | 'paint' | 'pinch';

const TOOL_KEYS: Record<string, ToolId> = {
  g: 'grass',
  b: 'bush',
  t: 'tree',
  m: 'mushroom',
  r: 'rabbit',
  d: 'deer',
  l: 'elephant',
  w: 'wolf',
  y: 'tiger',
  n: 'bear',
  s: 'snake',
  c: 'crocodile',
  k: 'seedbird',
  v: 'hawk',
  e: 'erase',
  i: 'inspect',
  x: 'cull',
  h: 'pan',
};

export class InputController {
  private readonly canvas: HTMLCanvasElement;
  private readonly camera: Camera;
  private readonly simulation: Simulation;
  private readonly renderer: Renderer;
  private readonly callbacks: InputCallbacks;
  private readonly pointers = new Map<number, TrackedPointer>();
  private mode: InteractionMode = 'idle';
  private activeTool: ToolId = 'pan';
  private panLast = { x: 0, y: 0 };
  private pinchPreviousDistance = 0;
  private pinchPreviousMid = { x: 0, y: 0 };
  private paintDown = { x: 0, y: 0 };
  private paintLast = { x: 0, y: 0, time: 0 };
  private paintStarted = false;
  private paintTapCandidate = false;
  private suppressTap = false;
  private hoverTimer: number | null = null;
  private lastHoverAt = 0;
  private mouseInside = false;
  private readonly handleKeyDown: (event: KeyboardEvent) => void;
  private readonly handleVisibility: () => void;
  private readonly handleWindowBlur: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    camera: Camera,
    simulation: Simulation,
    renderer: Renderer,
    callbacks: InputCallbacks,
  ) {
    this.canvas = canvas;
    this.camera = camera;
    this.simulation = simulation;
    this.renderer = renderer;
    this.callbacks = callbacks;
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    this.handleKeyDown = (event) => this.onKeyDown(event);
    window.addEventListener('keydown', this.handleKeyDown);
    this.handleVisibility = () => {
      if (document.visibilityState === 'hidden') this.clearPointers();
    };
    this.handleWindowBlur = () => this.clearPointers();
    document.addEventListener('visibilitychange', this.handleVisibility);
    window.addEventListener('blur', this.handleWindowBlur);
    this.setTool('pan');
  }

  setTool(tool: ToolId): void {
    this.activeTool = tool;
    this.renderer.activeTool = tool;
    if (!this.mouseInside) {
      this.canvas.style.cursor = this.cursorFor(tool);
    } else if (this.renderer.pointer.active) {
      this.updateHover(this.renderer.pointer.screenX, this.renderer.pointer.screenY);
    }
  }

  destroy(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.handleKeyDown);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    window.removeEventListener('blur', this.handleWindowBlur);
    if (this.hoverTimer !== null) window.cancelAnimationFrame(this.hoverTimer);
  }

  private cursorFor(tool: ToolId): string {
    if (tool === 'pan') return 'grab';
    if (tool === 'erase') return 'cell';
    if (tool === 'inspect') return 'help';
    if (tool === 'cull') return 'crosshair';
    return 'crosshair';
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    if (document.body.classList.contains('modal-open')) return;
    event.preventDefault();
    const point = this.localPoint(event);
    this.canvas.setPointerCapture?.(event.pointerId);
    this.pointers.set(event.pointerId, { x: point.x, y: point.y, pointerType: event.pointerType });

    if (event.pointerType !== 'mouse') this.mouseInside = false;
    this.renderer.pointer = { screenX: point.x, screenY: point.y, active: true };

    if (this.pointers.size >= 2) {
      this.suppressTap = true;
      this.paintTapCandidate = false;
      this.mode = 'pinch';
      this.setupPinch();
      this.callbacks.onInspect(null, point.x, point.y);
      this.renderer.hover = null;
      return;
    }

    const isPan = event.button === 1 || event.button === 2 || this.activeTool === 'pan';
    if (isPan) {
      this.mode = 'pan';
      this.panLast = point;
      this.canvas.style.cursor = 'grabbing';
      return;
    }

    this.mode = 'paint';
    this.paintDown = point;
    this.paintLast = { x: point.x, y: point.y, time: performance.now() };
    this.paintStarted = event.pointerType === 'mouse';
    this.paintTapCandidate = event.pointerType !== 'mouse';
    this.suppressTap = false;
    this.renderer.hover = null;
    if (event.pointerType === 'mouse') this.paintAt(point.x, point.y);
    this.updateBrushCursor(point.x, point.y);
  };

  private onPointerMove = (event: PointerEvent): void => {
    const point = this.localPoint(event);
    if (!this.pointers.has(event.pointerId)) {
      if (event.pointerType === 'mouse') {
        this.mouseInside = true;
        this.renderer.pointer = { screenX: point.x, screenY: point.y, active: !document.body.classList.contains('modal-open') };
        this.queueHover(point.x, point.y);
      }
      return;
    }
    const tracked = this.pointers.get(event.pointerId);
    if (tracked) {
      tracked.x = point.x;
      tracked.y = point.y;
    }

    if (this.pointers.size >= 2 && Array.from(this.pointers.values()).some((pointer) => pointer.pointerType !== 'mouse')) {
      if (this.mode !== 'pinch') {
        this.mode = 'pinch';
        this.suppressTap = true;
        this.setupPinch();
      }
      this.updatePinch();
      return;
    }

    if (this.mode === 'pinch') {
      this.mode = 'idle';
    }

    if (this.mode === 'pan') {
      const dx = point.x - this.panLast.x;
      const dy = point.y - this.panLast.y;
      if (dx !== 0 || dy !== 0) this.camera.panByScreen(dx, dy);
      this.panLast = point;
      this.renderer.pointer = { screenX: point.x, screenY: point.y, active: true };
      return;
    }

    if (this.mode === 'paint') {
      this.renderer.pointer = { screenX: point.x, screenY: point.y, active: true };
      const moveDistance = Math.hypot(point.x - this.paintDown.x, point.y - this.paintDown.y);
      if (!this.paintStarted && moveDistance > 7) {
        this.paintStarted = true;
        this.paintTapCandidate = false;
        this.paintAt(point.x, point.y);
      } else if (this.paintStarted && performance.now() - this.paintLast.time > 105) {
        const dist = Math.hypot(point.x - this.paintLast.x, point.y - this.paintLast.y);
        if (dist > 20) this.paintAt(point.x, point.y);
      }
      return;
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    const wasPaintMode = this.mode === 'paint';
    const shouldTapPaint = wasPaintMode && this.paintTapCandidate && !this.suppressTap;
    const point = this.localPoint(event);
    this.pointers.delete(event.pointerId);
    this.canvas.releasePointerCapture?.(event.pointerId);

    if (shouldTapPaint && this.pointers.size === 0) {
      this.paintAt(point.x, point.y);
    }

    if (this.pointers.size === 0) {
      this.mode = 'idle';
      this.suppressTap = false;
      this.paintTapCandidate = false;
      this.paintStarted = false;
      if (event.pointerType !== 'mouse') this.renderer.pointer.active = false;
      this.canvas.style.cursor = this.cursorFor(this.activeTool);
      if (event.pointerType !== 'mouse') {
        this.callbacks.onInspect(null, point.x, point.y);
        this.renderer.hover = null;
      }
    } else if (this.pointers.size === 1) {
      const remaining = Array.from(this.pointers.values())[0];
      if (remaining) {
        this.mode = 'pan';
        this.panLast = { x: remaining.x, y: remaining.y };
        this.canvas.style.cursor = 'grabbing';
      }
      this.paintTapCandidate = false;
      this.suppressTap = true;
    }
  };

  private onPointerLeave = (): void => {
    this.mouseInside = false;
    if (this.pointers.size === 0) {
      this.renderer.pointer.active = false;
      this.renderer.hover = null;
      this.callbacks.onInspect(null, 0, 0);
    }
  };

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    if (document.body.classList.contains('modal-open')) return;
    const point = this.localPoint(event);
    const factor = Math.exp(-event.deltaY * 0.0014);
    this.camera.zoomBy(clamp(factor, 0.7, 1.3), point.x, point.y);
    this.renderer.pointer = { screenX: point.x, screenY: point.y, active: true };
  };

  private onKeyDown(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (document.body.classList.contains('modal-open')) return;
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    const key = event.key.toLowerCase();

    if (key === ' ' || event.code === 'Space') {
      if (target && /^(BUTTON|A)$/.test(target.tagName)) return;
      event.preventDefault();
      this.callbacks.onTogglePause();
      return;
    }
    if (key === 'f') {
      event.preventDefault();
      this.callbacks.onFitIsland();
      return;
    }
    if (key === '+' || key === '=') {
      event.preventDefault();
      this.camera.zoomBy(1.2);
      return;
    }
    if (key === '-' || key === '_') {
      event.preventDefault();
      this.camera.zoomBy(1 / 1.2);
      return;
    }
    if (key === '1' || key === '2' || key === '4' || key === '8') {
      event.preventDefault();
      this.callbacks.onSpeedChange(Number(key));
      return;
    }
    if (key === 'escape') {
      this.callbacks.onPick(null);
      this.callbacks.onInspect(null, 0, 0);
      this.renderer.hover = null;
      return;
    }
    const tool = TOOL_KEYS[key];
    if (tool) {
      event.preventDefault();
      this.callbacks.onRequestTool(tool);
    }
  }

  private paintAt(screenX: number, screenY: number): void {
    const world = this.camera.screenToWorld(screenX, screenY);
    this.paintLast = { x: screenX, y: screenY, time: performance.now() };
    this.paintStarted = true;
    this.renderer.pointer = { screenX, screenY, active: true };
    if (this.activeTool === 'erase') {
      this.callbacks.onErase(world.x, world.y);
      return;
    }
    if (this.activeTool === 'cull') {
      this.callbacks.onCull(world.x, world.y);
      return;
    }
    if (this.activeTool === 'inspect') {
      this.callbacks.onPick(this.simulation.pickOrganism(world.x, world.y));
      return;
    }
    if (this.activeTool !== 'pan') {
      this.callbacks.onPlace(this.activeTool, world.x, world.y);
    }
  }

  private setupPinch(): void {
    const [first, second] = Array.from(this.pointers.values());
    if (!first || !second) return;
    this.pinchPreviousDistance = Math.hypot(second.x - first.x, second.y - first.y);
    this.pinchPreviousMid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
  }

  private updatePinch(): void {
    const [first, second] = Array.from(this.pointers.values());
    if (!first || !second) return;
    const distance = Math.hypot(second.x - first.x, second.y - first.y);
    const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    if (this.pinchPreviousDistance > 0 && this.pinchPreviousMid.x !== 0) {
      const factor = clamp(distance / this.pinchPreviousDistance, 0.65, 1.55);
      this.camera.zoomBy(factor, mid.x, mid.y);
      this.camera.panByScreen(mid.x - this.pinchPreviousMid.x, mid.y - this.pinchPreviousMid.y);
    }
    this.pinchPreviousDistance = distance;
    this.pinchPreviousMid = mid;
    this.renderer.pointer = { screenX: mid.x, screenY: mid.y, active: false };
  }

  private queueHover(screenX: number, screenY: number): void {
    const now = performance.now();
    if (now - this.lastHoverAt < 55) return;
    this.lastHoverAt = now;
    if (this.hoverTimer !== null) window.cancelAnimationFrame(this.hoverTimer);
    this.hoverTimer = window.requestAnimationFrame(() => {
      this.hoverTimer = null;
      this.updateHover(screenX, screenY);
    });
  }

  private updateHover(screenX: number, screenY: number): void {
    if (this.pointers.size > 0 || document.body.classList.contains('modal-open')) return;
    const world = this.camera.screenToWorld(screenX, screenY);
    const info = this.simulation.pickOrganism(world.x, world.y);
    this.renderer.pointer = { screenX, screenY, active: true };
    if (info) {
      this.renderer.hover = { id: info.id, kind: info.kind };
      this.callbacks.onInspect(info, screenX, screenY);
      this.canvas.style.cursor = this.activeTool === 'pan' ? 'pointer' : this.cursorFor(this.activeTool);
    } else {
      this.renderer.hover = null;
      this.callbacks.onInspect(null, screenX, screenY);
      this.canvas.style.cursor = this.cursorFor(this.activeTool);
    }
  }

  private updateBrushCursor(screenX: number, screenY: number): void {
    this.renderer.pointer = { screenX, screenY, active: true };
  }

  private localPoint(event: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }

  private clearPointers(): void {
    this.pointers.clear();
    this.mode = 'idle';
    this.renderer.pointer.active = false;
    this.paintStarted = false;
    this.paintTapCandidate = false;
    this.suppressTap = false;
    this.callbacks.onInspect(null, 0, 0);
    this.renderer.hover = null;
    this.canvas.style.cursor = this.cursorFor(this.activeTool);
  }
}

export type { PointerState };
