import type { OrganismInfo } from '../game/simulation';
import type { DisasterType, ToolId, Weather } from '../game/types';
import type { SaveSlotId } from '../game/persistence';

export type ToastTone = 'info' | 'success' | 'error' | 'disaster';
export type SaveState = 'saved' | 'saving' | 'error';

export interface UICallbacks {
  onToolChange: (tool: ToolId) => void;
  onSpeedChange: (speed: number) => void;
  onTogglePause: () => void;
  onWeatherChange: (weather: Weather) => void;
  onDisaster: (type: DisasterType) => void;
  onReset: () => void;
  onSaveSlot: (slot: SaveSlotId) => void;
  onLoadSlot: (slot: SaveSlotId) => void;
  onDeleteSlot: (slot: SaveSlotId) => void;
  onExportSave: () => void;
  onImportSave: (text: string) => void;
  onToggleTrails: () => void;
  onInspectPin: (id: number | null) => void;
  onCullRadius: (radius: number) => void;
  onFocusAnimal: (id: number) => void;
  onFitIsland: () => void;
}

/**
 * Contract between the app shell and the DOM interface. The app owns simulation
 * actions; the UI only renders state and asks for changes through these methods.
 */
export interface EcoUIHandle {
  update(now: number, force?: boolean): void;
  setActiveTool(tool: ToolId): void;
  showInspect(info: OrganismInfo | null, screenX: number, screenY: number): void;
  hideInspect(): void;
  showInspectDetail(info: OrganismInfo): void;
  hideInspectDetail(): void;
  showToast(message: string, tone?: ToastTone): void;
  setSaveState(state: SaveState, detail?: string): void;
  setTrailsEnabled(enabled: boolean): void;
  setCullRadius(radius: number): void;
  dismissHint(remember?: boolean): void;
}
