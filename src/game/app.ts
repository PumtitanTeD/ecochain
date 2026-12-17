import { WEATHER } from './config';
import { InputController } from './input';
import {
  SaveManager,
  clearSavedGame,
  deleteSlot,
  exportSaveText,
  loadSavedGame,
  loadSlot,
  parseImportText,
  saveGameToSlot,
} from './persistence';
import type { SaveSlotId } from './persistence';
import { Simulation } from './simulation';
import type { DisasterType, SpeciesId, ToolId, Weather } from './types';
import { Camera } from '../render/camera';
import { Renderer } from '../render/renderer';
import { EcoUI } from '../ui/ui';

const DEFAULT_CULL_RADIUS = 120;

export class EcoChainApp {
  private readonly simulation: Simulation;
  private readonly camera: Camera;
  private readonly renderer: Renderer;
  private readonly ui: EcoUI;
  private readonly input: InputController;
  private readonly saveManager: SaveManager;
  private lastFrame = 0;
  private running = true;
  private lastEraseNotice = 0;
  private lastCullNotice = 0;
  private hasPlaced = false;
  private trailsEnabled = false;
  private cullRadius = DEFAULT_CULL_RADIUS;
  constructor() {
    const sessionSeed = ((Date.now() & 0xffffffff) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    this.simulation = new Simulation({ seed: sessionSeed });
    const loaded = loadSavedGame();
    let restored = false;
    let fromBackup = false;
    if (loaded) {
      if (this.simulation.restore(loaded.data)) {
        restored = true;
        fromBackup = loaded.fromBackup;
      }
    }

    const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas');
    if (!canvas) throw new Error('EcoChain canvas is missing from the page.');
    this.camera = new Camera();
    this.renderer = new Renderer(canvas, this.simulation, this.camera);
    this.renderer.trailsEnabled = this.trailsEnabled;
    this.renderer.cullRadius = this.cullRadius;
    this.camera.setViewport(canvas.clientWidth, canvas.clientHeight);
    this.camera.initialView();

    this.ui = new EcoUI(this.simulation, this.camera, {
      onToolChange: (tool) => this.selectTool(tool),
      onSpeedChange: (speed) => this.changeSpeed(speed),
      onTogglePause: () => this.togglePause(),
      onWeatherChange: (weather) => this.changeWeather(weather),
      onDisaster: (type) => this.releaseDisaster(type),
      onReset: () => this.resetIsland(),
      onSaveSlot: (slot) => this.saveToSlot(slot),
      onLoadSlot: (slot) => this.loadFromSlot(slot),
      onDeleteSlot: (slot) => this.removeSlot(slot),
      onExportSave: () => this.exportSave(),
      onImportSave: (text) => this.importSave(text),
      onToggleTrails: () => this.toggleTrails(),
      onInspectPin: (id) => this.pinInspection(id),
      onCullRadius: (radius) => this.setCullRadius(radius),
      onFocusAnimal: (id) => this.focusAnimal(id),
      onFitIsland: () => this.fitIsland(),
    });
    this.ui.setTrailsEnabled(this.trailsEnabled);
    this.ui.setCullRadius(this.cullRadius);

    this.input = new InputController(canvas, this.camera, this.simulation, this.renderer, {
      onPlace: (species, x, y) => this.place(species, x, y),
      onErase: (x, y) => this.erase(x, y),
      onCull: (x, y) => this.cull(x, y),
      onInspect: (info, screenX, screenY) => {
        if (info) this.ui.showInspect(info, screenX, screenY);
        else this.ui.hideInspect();
      },
      onPick: (info) => this.pinInspection(info && info.kind === 'animal' ? info.id : null),
      onRequestTool: (tool) => this.selectTool(tool),
      onTogglePause: () => this.togglePause(),
      onSpeedChange: (speed) => this.changeSpeed(speed),
      onFitIsland: () => this.fitIsland(),
    });

    this.saveManager = new SaveManager(this.simulation, (result) => {
      if (result.ok) {
        this.ui.setSaveState('saved');
      } else {
        this.ui.setSaveState('error', result.message);
      }
    });
    this.saveManager.start();

    this.syncUI();
    if (restored) {
      this.ui.setSaveState('saved');
      window.setTimeout(() => {
        this.ui.showToast(
          fromBackup
            ? 'Your island was recovered from the backup save.'
            : 'Welcome back. The island is exactly where you left it.',
          'success',
        );
      }, 700);
    } else if (loaded) {
      window.setTimeout(() => {
        this.ui.showToast('That autosave could not be read, so a fresh island has begun.', 'error');
      }, 700);
    }

    this.lastFrame = performance.now();
    this.bindLifecycle();
    this.ui.update(performance.now(), true);
    requestAnimationFrame(this.frame);
    document.body.classList.add('app-ready');
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    const dt = this.lastFrame > 0 ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0;
    this.lastFrame = now;
    this.simulation.update(dt);
    this.renderer.render(dt, now / 1000);
    this.ui.update(now);
    requestAnimationFrame(this.frame);
  };

  private selectTool(tool: ToolId): void {
    this.ui.setActiveTool(tool);
    this.input.setTool(tool);
    this.renderer.activeTool = tool;
  }

  private changeSpeed(speed: number): void {
    this.simulation.setSpeed(speed);
    this.syncUI();
  }

  private togglePause(): void {
    this.simulation.togglePaused();
    this.ui.update(performance.now(), true);
    this.ui.showToast(this.simulation.paused ? 'Time is paused. Take a breath.' : 'Time moves again.', 'info');
  }

  private changeWeather(weather: Weather): void {
    const changed = this.simulation.setWeather(weather);
    if (changed) {
      this.ui.showToast(`The sky turns to ${WEATHER[weather].label.toLowerCase()}.`, 'info');
      this.ui.update(performance.now(), true);
    } else {
      this.ui.showToast(`The weather is already ${WEATHER[weather].label.toLowerCase()}.`, 'info');
    }
  }

  private releaseDisaster(type: DisasterType): void {
    const result = this.simulation.triggerDisaster(type);
    if (!result.ok) {
      this.ui.showToast(result.message, 'error');
      return;
    }
    this.ui.update(performance.now(), true);
    this.ui.showToast(result.message, 'disaster');
    if (result.x !== undefined && result.y !== undefined) {
      const zoom = type === 'disease' ? 1.05 : type === 'earthquake' ? 0.62 : 0.82;
      this.camera.focus(result.x, result.y, zoom);
    }
    this.ui.dismissHint();
  }

  private place(species: SpeciesId, x: number, y: number): void {
    const result = this.simulation.placeSpecies(species, x, y);
    if (!result.ok) {
      this.ui.showToast(result.message, 'error');
      return;
    }
    if (!this.hasPlaced) {
      this.hasPlaced = true;
      this.ui.dismissHint();
    }
    this.ui.update(performance.now(), true);
  }

  private erase(x: number, y: number): void {
    const result = this.simulation.removeAt(x, y);
    if (!result.ok) {
      const now = performance.now();
      if (now - this.lastEraseNotice > 2600) {
        this.lastEraseNotice = now;
        this.ui.showToast(result.message, 'info');
      }
      return;
    }
    this.pinInspection(null);
    this.ui.update(performance.now(), true);
  }

  private cull(x: number, y: number): void {
    const result = this.simulation.removeArea(x, y, this.cullRadius);
    const now = performance.now();
    if (!result.ok) {
      if (now - this.lastEraseNotice > 2200) {
        this.lastEraseNotice = now;
        this.ui.showToast(result.message, 'info');
      }
      return;
    }
    if (now - this.lastCullNotice > 2200) {
      this.lastCullNotice = now;
      this.ui.showToast(result.message, 'info');
      this.ui.dismissHint();
    }
    this.pinInspection(null);
    this.ui.update(performance.now(), true);
  }

  private setCullRadius(radius: number): void {
    this.cullRadius = Math.max(60, Math.min(220, Math.round(radius)));
    this.renderer.cullRadius = this.cullRadius;
    this.ui.setCullRadius(this.cullRadius);
  }

  private toggleTrails(): void {
    this.trailsEnabled = !this.trailsEnabled;
    this.renderer.trailsEnabled = this.trailsEnabled;
    this.ui.setTrailsEnabled(this.trailsEnabled);
    this.ui.showToast(
      this.trailsEnabled ? 'Movement trails are on for every animal.' : 'Movement trails are off.',
      'info',
    );
  }

  private pinInspection(id: number | null): void {
    if (id === null) {      this.renderer.pinnedId = null;
      this.ui.hideInspectDetail();
      return;
    }
    const info = this.simulation.inspectAnimal(id);
    if (!info) {      this.renderer.pinnedId = null;
      this.ui.hideInspectDetail();
      return;
    }    this.renderer.pinnedId = id;
    this.ui.showInspectDetail(info);
  }

  private focusAnimal(id: number): void {
    const animal = this.simulation.animalById.get(id);
    if (!animal) {
      this.ui.showToast('That animal is no longer on the island.', 'info');
      return;
    }
    this.pinInspection(id);
    this.camera.focus(animal.x, animal.y, Math.max(this.camera.zoom, 1.15));
  }

  private saveToSlot(slot: SaveSlotId): void {
    const result = this.saveManager.saveTo(slot);
    if (result.ok) {
      this.ui.showToast(result.message, 'success');
      this.ui.update(performance.now(), true);
    } else {
      this.ui.showToast(result.message, 'error');
    }
  }

  private loadFromSlot(slot: SaveSlotId): void {
    const loaded = loadSlot(slot);
    if (!loaded) {
      this.ui.showToast('That save slot is empty.', 'info');
      return;
    }
    if (!this.simulation.restore(loaded.data)) {
      this.ui.showToast('That save could not be restored.', 'error');
      return;
    }    this.renderer.pinnedId = null;
    this.ui.hideInspectDetail();
    this.ui.hideInspect();
    this.ui.setSaveState('saved');
    this.ui.update(performance.now(), true);
    this.camera.fitToIsland(90, 0.95);
    saveGameToSlot(this.simulation, 'auto');
    this.ui.showToast(
      loaded.fromBackup ? `Recovered ${slot} from its backup and loaded it.` : 'Save loaded.',
      'success',
    );
  }

  private removeSlot(slot: SaveSlotId): void {
    deleteSlot(slot);
    this.ui.update(performance.now(), true);
    this.ui.showToast('Save slot cleared.', 'info');
  }

  private exportSave(): void {
    try {
      const text = exportSaveText(this.simulation);
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const day = this.simulation.getCalendar().dayNumber;
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `ecochain-day-${day}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      this.ui.showToast('Simulation exported as a JSON file.', 'success');
    } catch {
      this.ui.showToast('The export could not be created.', 'error');
    }
  }

  private importSave(text: string): void {
    const parsed = parseImportText(text);
    if (!parsed.ok || !parsed.data) {
      this.ui.showToast(parsed.message, 'error');
      return;
    }
    if (!this.simulation.restore(parsed.data)) {
      this.ui.showToast('That save file is structurally invalid and was not loaded.', 'error');
      return;
    }    this.renderer.pinnedId = null;
    this.ui.hideInspectDetail();
    this.ui.hideInspect();
    this.ui.update(performance.now(), true);
    this.camera.fitToIsland(90, 0.95);
    saveGameToSlot(this.simulation, 'auto');
    this.ui.showToast(parsed.message, 'success');
  }

  private fitIsland(): void {
    this.camera.fitToIsland(90, 0.95);
  }

  private resetIsland(): void {
    this.saveManager.stop();
    this.running = false;
    clearSavedGame();
    window.location.reload();
  }

  private syncUI(): void {
    this.ui.update(performance.now(), true);
  }

  private bindLifecycle(): void {
    window.addEventListener('resize', () => {
      this.renderer.resize();
    });
    window.addEventListener('beforeunload', () => {
      this.saveManager.save();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.lastFrame = performance.now();
      }
    });
    window.addEventListener('blur', () => {
      this.saveManager.save();
    });
  }

  dispose(): void {
    this.running = false;
    this.saveManager.stop();
    this.input.destroy();
  }
}
