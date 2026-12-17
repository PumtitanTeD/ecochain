import type { Simulation } from './simulation';
import type { SavedGame } from './types';

export type SaveSlotId = 'auto' | 'slot1' | 'slot2' | 'slot3';

export const SAVE_SLOTS: SaveSlotId[] = ['auto', 'slot1', 'slot2', 'slot3'];

export const SLOT_LABELS: Record<SaveSlotId, string> = {
  auto: 'Autosave',
  slot1: 'Slot 1',
  slot2: 'Slot 2',
  slot3: 'Slot 3',
};

const PREFIX = 'ecochain.save.v2.';
const LEGACY_KEY = 'ecochain.save.v1';
const LEGACY_BACKUP_KEY = 'ecochain.save.v1.backup';

function slotKey(slot: SaveSlotId): string {
  return `${PREFIX}${slot}`;
}

function backupKey(slot: SaveSlotId): string {
  return `${PREFIX}${slot}.backup`;
}

export interface SaveResult {
  ok: boolean;
  savedAt: number;
  bytes: number;
  message: string;
  slot: SaveSlotId;
}

export interface SaveSlotInfo {
  id: SaveSlotId;
  label: string;
  exists: boolean;
  savedAt: number | null;
  bytes: number;
  version: number | null;
  day: number | null;
  animals: number;
  plants: number;
  fromBackup: boolean;
}

function getStorage(): Storage | null {
  try {
    const testKey = '__ecochain_test__';
    window.localStorage.setItem(testKey, '1');
    window.localStorage.removeItem(testKey);
    return window.localStorage;
  } catch {
    return null;
  }
}

function isSavedGame(value: unknown): value is SavedGame {
  if (!value || typeof value !== 'object') return false;
  const data = value as Partial<SavedGame>;
  return (
    (data.version === 1 || data.version === 2) &&
    typeof data.time === 'number' &&
    Number.isFinite(data.time) &&
    Array.isArray(data.plants) &&
    Array.isArray(data.animals) &&
    Array.isArray(data.moisture) &&
    Array.isArray(data.fertility) &&
    Array.isArray(data.scorch)
  );
}

function parseSave(raw: string | null): SavedGame | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isSavedGame(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

interface ResolvedSlot {
  raw: string;
  data: SavedGame;
  fromBackup: boolean;
}

/**
 * Finds the newest readable record for a slot. A corrupt primary record falls
 * back to the backup, then (for the autosave only) to the legacy v1 keys.
 */
function resolveSlotRecord(storage: Storage, slot: SaveSlotId): ResolvedSlot | null {
  const candidates: Array<{ key: string; backup: boolean }> = [{ key: slotKey(slot), backup: false }];
  candidates.push({ key: backupKey(slot), backup: true });
  if (slot === 'auto') {
    candidates.push({ key: LEGACY_KEY, backup: false });
    candidates.push({ key: LEGACY_BACKUP_KEY, backup: true });
  }
  for (const candidate of candidates) {
    const raw = storage.getItem(candidate.key);
    if (!raw) continue;
    const data = parseSave(raw);
    if (data) return { raw, data, fromBackup: candidate.backup };
  }
  return null;
}

export function loadSlot(slot: SaveSlotId): { data: SavedGame; fromBackup: boolean } | null {
  const storage = getStorage();
  if (!storage) return null;
  const resolved = resolveSlotRecord(storage, slot);
  return resolved ? { data: resolved.data, fromBackup: resolved.fromBackup } : null;
}

/** Startup load: the autosave slot, with transparent migration from the v1 key. */
export function loadSavedGame(): { data: SavedGame; fromBackup: boolean } | null {
  return loadSlot('auto');
}

export function saveGameToSlot(simulation: Simulation, slot: SaveSlotId, savedAt = Date.now()): SaveResult {
  const storage = getStorage();
  if (!storage) {
    return { ok: false, savedAt, bytes: 0, message: 'Local storage is unavailable in this browser.', slot };
  }
  try {
    const saved = simulation.serialize(savedAt);
    const json = JSON.stringify(saved);
    const key = slotKey(slot);
    const previous = storage.getItem(key);
    if (previous) {
      try {
        storage.setItem(backupKey(slot), previous);
      } catch {
        // A full backup slot is optional; the primary save still gets its chance below.
      }
    }
    try {
      storage.setItem(key, json);
    } catch {
      storage.removeItem(backupKey(slot));
      storage.setItem(key, json);
    }
    simulation.markAutosaved(savedAt);
    return {
      ok: true,
      savedAt,
      bytes: new Blob([json]).size,
      message: slot === 'auto' ? 'Island autosaved locally.' : `Island saved to ${SLOT_LABELS[slot]}.`,
      slot,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown storage error';
    return { ok: false, savedAt, bytes: 0, message: `Could not save the island: ${message}`, slot };
  }
}

export function saveGame(simulation: Simulation, savedAt = Date.now()): SaveResult {
  return saveGameToSlot(simulation, 'auto', savedAt);
}

export function deleteSlot(slot: SaveSlotId): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(slotKey(slot));
    storage.removeItem(backupKey(slot));
    if (slot === 'auto') {
      storage.removeItem(LEGACY_KEY);
      storage.removeItem(LEGACY_BACKUP_KEY);
    }
  } catch {
    // Storage may be locked; nothing else can be done.
  }
}

export function clearSavedGame(): void {
  deleteSlot('auto');
}

export function listSlots(): SaveSlotInfo[] {
  const storage = getStorage();
  return SAVE_SLOTS.map((id) => {
    const base: SaveSlotInfo = {
      id,
      label: SLOT_LABELS[id],
      exists: false,
      savedAt: null,
      bytes: 0,
      version: null,
      day: null,
      animals: 0,
      plants: 0,
      fromBackup: false,
    };
    if (!storage) return base;
    try {
      const resolved = resolveSlotRecord(storage, id);
      if (!resolved) return base;
      return {
        ...base,
        exists: true,
        savedAt: resolved.data.savedAt,
        bytes: new Blob([resolved.raw]).size,
        version: resolved.data.version,
        day: Math.floor(resolved.data.time / 90) + 1,
        animals: resolved.data.animals.length,
        plants: resolved.data.plants.length,
        fromBackup: resolved.fromBackup,
      };
    } catch {
      return base;
    }
  });
}

export function hasAnySave(): boolean {
  return listSlots().some((slot) => slot.exists);
}

export interface ImportResult {
  ok: boolean;
  data?: SavedGame;
  message: string;
}

/** Simulation import/export as a portable JSON document. */
export function exportSaveText(simulation: Simulation, exportedAt = Date.now()): string {
  return JSON.stringify(
    {
      app: 'ecochain',
      kind: 'save-export',
      formatVersion: 2,
      exportedAt,
      save: simulation.serialize(exportedAt),
    },
    null,
    2,
  );
}

export function parseImportText(text: string): ImportResult {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { ok: false, message: 'That file is empty.' };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, message: 'That file is not an EcoChain save.' };
    }
    const wrapper = parsed as { app?: unknown; save?: unknown };
    const candidate = wrapper.save ?? parsed;
    if (!isSavedGame(candidate)) {
      return { ok: false, message: 'That file is not a valid EcoChain save.' };
    }
    return {
      ok: true,
      data: candidate,
      message:
        candidate.version === 1
          ? 'Legacy save imported. It will be upgraded to the current format when saved.'
          : 'Save imported.',
    };
  } catch {
    return { ok: false, message: 'That file could not be read as JSON.' };
  }
}

/** Small compatibility helper retained for the earlier UI. */
export interface SaveSnapshot {
  exists: boolean;
  savedAt: number | null;
  bytes: number;
}

export function inspectSavedGame(): SaveSnapshot {
  const auto = listSlots()[0];
  return { exists: Boolean(auto?.exists), savedAt: auto?.savedAt ?? null, bytes: auto?.bytes ?? 0 };
}

export type SaveListener = (result: SaveResult) => void;

export class SaveManager {
  private readonly simulation: Simulation;
  private readonly listener: SaveListener;
  private intervalId: number | null = null;
  private hiddenHandler: (() => void) | null = null;
  private pageHideHandler: (() => void) | null = null;
  private stopped = false;

  constructor(simulation: Simulation, listener: SaveListener) {
    this.simulation = simulation;
    this.listener = listener;
  }

  start(intervalMs = 10_000): void {
    this.stop();
    this.stopped = false;
    this.intervalId = window.setInterval(() => {
      if (this.stopped) return;
      this.save();
    }, intervalMs);
    this.hiddenHandler = () => {
      if (document.visibilityState === 'hidden') this.save();
    };
    this.pageHideHandler = () => this.save();
    document.addEventListener('visibilitychange', this.hiddenHandler);
    window.addEventListener('pagehide', this.pageHideHandler);
  }

  save(): void {
    if (this.stopped) return;
    this.listener(saveGameToSlot(this.simulation, 'auto'));
  }

  saveTo(slot: SaveSlotId): SaveResult {
    const result = saveGameToSlot(this.simulation, slot);
    this.listener(result);
    return result;
  }

  stop(): void {
    this.stopped = true;
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.hiddenHandler) {
      document.removeEventListener('visibilitychange', this.hiddenHandler);
      this.hiddenHandler = null;
    }
    if (this.pageHideHandler) {
      window.removeEventListener('pagehide', this.pageHideHandler);
      this.pageHideHandler = null;
    }
  }
}
