import { SAVE_SLOTS, SLOT_LABELS, listSlots } from '../game/persistence';
import type { SaveSlotId, SaveSlotInfo } from '../game/persistence';
import type { SaveState } from './contract';
import { icon } from './icons';

export interface SaveSlotsCallbacks {
  onSaveSlot: (slot: SaveSlotId) => void;
  onLoadSlot: (slot: SaveSlotId) => void;
  onDeleteSlot: (slot: SaveSlotId) => void;
  onExport: () => void;
  onImportText: (text: string) => void;
  notify: (message: string, tone: 'info' | 'success' | 'error') => void;
  getSaveState: () => { state: SaveState; detail: string; savedAt: number | null };
}

const MAX_IMPORT_BYTES = 16 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(stamp: number | null): string {
  if (!stamp) return 'Never';
  const date = new Date(stamp);
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function relativeTime(stamp: number | null): string {
  if (!stamp) return 'Not yet saved';
  const diff = Math.max(0, Date.now() - stamp);
  if (diff < 12_000) return 'Saved just now';
  if (diff < 90_000) return `Saved ${Math.round(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `Saved ${Math.round(diff / 60_000)} min ago`;
  return `Saved ${formatDate(stamp)}`;
}

/**
 * Save-slot manager rendered inside a modal. Every action goes back through the
 * app shell, so this module never touches storage or the simulation directly.
 */
export class SaveSlotsView {
  private readonly root: HTMLElement;
  private readonly cb: SaveSlotsCallbacks;
  private readonly statusRow: HTMLElement;
  private readonly statusText: HTMLElement;
  private readonly statusDot: HTMLElement;
  private readonly listWrap: HTMLElement;
  private readonly errorLine: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private pendingDelete: SaveSlotId | null = null;
  private pendingTimer: number | null = null;

  constructor(root: HTMLElement, cb: SaveSlotsCallbacks) {
    this.root = root;
    this.cb = cb;
    this.root.classList.add('save-root');
    this.root.replaceChildren();

    const status = document.createElement('div');
    status.className = 'save-status';
    this.statusDot = document.createElement('span');
    this.statusDot.className = 'autosave-dot';
    this.statusText = document.createElement('span');
    this.statusText.className = 'save-status-text';
    this.statusRow = status;
    status.append(this.statusDot, this.statusText);

    this.listWrap = document.createElement('div');
    this.listWrap.className = 'save-slots';

    this.errorLine = document.createElement('p');
    this.errorLine.className = 'save-error';
    this.errorLine.hidden = true;
    this.errorLine.setAttribute('role', 'alert');

    const transfer = document.createElement('div');
    transfer.className = 'save-transfer';
    const exportButton = document.createElement('button');
    exportButton.type = 'button';
    exportButton.className = 'btn btn-secondary';
    exportButton.innerHTML = `${icon('download')}<span>Export file</span>`;
    exportButton.addEventListener('click', () => {
      this.clearError();
      this.cb.onExport();
      window.setTimeout(() => this.refresh(), 120);
    });
    const importButton = document.createElement('button');
    importButton.type = 'button';
    importButton.className = 'btn btn-secondary';
    importButton.innerHTML = `${icon('upload')}<span>Import file</span>`;
    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = '.json,application/json';
    this.fileInput.hidden = true;
    this.fileInput.addEventListener('change', () => this.handleFile());
    importButton.addEventListener('click', () => {
      this.clearError();
      this.fileInput.click();
    });
    transfer.append(exportButton, importButton, this.fileInput);

    const hint = document.createElement('p');
    hint.className = 'save-hint';
    hint.textContent =
      'Autosave runs every 10 seconds. Manual slots keep their own copy, and each save leaves a rolling backup behind it.';

    this.root.append(status, this.listWrap, this.errorLine, transfer, hint);
    this.refresh();
  }

  /** Public so the app can reflect autosave changes without rebuilding the list. */
  setSaveState(): void {
    const { state, detail, savedAt } = this.cb.getSaveState();
    this.statusDot.classList.toggle('error', state === 'error');
    this.statusDot.classList.toggle('saving', state === 'saving');
    const text =
      state === 'saving'
        ? 'Saving the island…'
        : state === 'error'
          ? detail || 'Autosave could not reach local storage.'
          : relativeTime(savedAt);
    if (this.statusText.textContent !== text) this.statusText.textContent = text;
    this.statusRow.classList.toggle('error', state === 'error');
  }

  refresh(): void {
    const slots = listSlots().sort((a, b) => SAVE_SLOTS.indexOf(a.id) - SAVE_SLOTS.indexOf(b.id));
    if (this.pendingDelete && !slots.some((slot) => slot.id === this.pendingDelete && slot.exists)) {
      this.clearPending();
    }
    this.listWrap.replaceChildren();
    for (const slot of slots) this.listWrap.append(this.slotCard(slot));
    this.setSaveState();
  }

  destroy(): void {
    this.clearPending();
    this.root.replaceChildren();
  }

  private slotCard(slot: SaveSlotInfo): HTMLElement {
    const card = document.createElement('article');
    card.className = `save-slot${slot.exists ? ' has-save' : ' is-empty'}${slot.id === 'auto' ? ' is-auto' : ''}`;
    card.dataset.slot = slot.id;

    const head = document.createElement('header');
    head.className = 'save-slot-head';
    const iconWrap = document.createElement('span');
    iconWrap.className = 'save-slot-icon';
    iconWrap.innerHTML = icon(slot.id === 'auto' ? 'save' : 'reset');
    const titleWrap = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = SLOT_LABELS[slot.id];
    const subtitle = document.createElement('small');
    subtitle.textContent = slot.exists
      ? `${formatDate(slot.savedAt)} · ${relativeTime(slot.savedAt).replace('Saved ', '')}`
      : slot.id === 'auto'
        ? 'The island saves itself here'
        : 'Empty slot — free to use';
    titleWrap.append(title, subtitle);
    head.append(iconWrap, titleWrap);
    if (slot.fromBackup) {
      const backup = document.createElement('span');
      backup.className = 'save-badge backup';
      backup.textContent = 'Backup';
      backup.title = 'The primary copy failed to parse, so the rolling backup is shown.';
      head.append(backup);
    }

    const meta = document.createElement('div');
    meta.className = 'save-slot-meta';
    const metaItems: Array<[string, string]> = [
      [slot.exists && slot.day !== null ? `Day ${slot.day}` : '—', 'island day'],
      [slot.exists ? String(slot.animals) : '—', 'animals'],
      [slot.exists ? String(slot.plants) : '—', 'plants'],
      [slot.exists ? formatBytes(slot.bytes) : '—', 'size'],
    ];
    for (const [value, label] of metaItems) {
      const cell = document.createElement('span');
      const strong = document.createElement('b');
      strong.textContent = value;
      const small = document.createElement('small');
      small.textContent = label;
      cell.append(strong, small);
      meta.append(cell);
    }

    const actions = document.createElement('div');
    actions.className = 'save-slot-actions';    const saveButton = this.actionButton('Save', 'save', () => {
      this.clearError();
      this.cb.onSaveSlot(slot.id);
      this.refresh();
    });
    saveButton.classList.add('save-primary');
    const loadButton = this.actionButton('Load', 'load', () => {
      this.clearError();
      this.cb.onLoadSlot(slot.id);
      this.refresh();
    });
    loadButton.disabled = !slot.exists;
    const deleteButton = this.actionButton(this.pendingDelete === slot.id ? 'Confirm delete' : 'Delete', 'delete', () => {
      if (this.pendingDelete === slot.id) {
        this.clearPending();
        this.cb.onDeleteSlot(slot.id);
        this.refresh();
        return;
      }
      this.pendingDelete = slot.id;
      this.clearPendingTimer();
      this.pendingTimer = window.setTimeout(() => {
        this.pendingDelete = null;
        this.pendingTimer = null;
        this.refresh();
      }, 5000);
      this.refresh();
    });
    deleteButton.disabled = !slot.exists;
    deleteButton.classList.add('save-danger');
    actions.append(saveButton, loadButton, deleteButton);
    if (this.pendingDelete === slot.id) {
      const cancel = this.actionButton('Cancel', 'cancel', () => {
        this.clearPending();
        this.refresh();
      });
      actions.append(cancel);
    }

    if (slot.exists) card.append(head, meta, actions);
    else card.append(head, actions);
    return card;
  }

  private actionButton(label: string, action: string, handler: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'save-slot-btn';
    button.dataset.action = action;
    button.textContent = label;
    button.addEventListener('click', handler);
    return button;
  }

  private handleFile(): void {
    const file = this.fileInput.files?.[0];
    this.fileInput.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      this.showError('That file is too large to be an EcoChain save (16 MB limit).');
      this.cb.notify('That file is too large to be an EcoChain save.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (!text.trim()) {
        this.showError('That file was empty. Nothing was imported.');
        this.cb.notify('That file was empty.', 'error');
        return;
      }
      this.clearError();
      this.cb.onImportText(text);
      window.setTimeout(() => this.refresh(), 120);
    };
    reader.onerror = () => {
      this.showError('That file could not be read. It may be locked, damaged, or blocked by the browser.');
      this.cb.notify('That file could not be read.', 'error');
    };
    reader.onabort = () => {
      this.showError('Reading the file was interrupted. Please try again.');
    };
    try {
      reader.readAsText(file);
    } catch {
      this.showError('This browser refused to open that file. Try another save file.');
      this.cb.notify('This browser refused to open that file.', 'error');
    }
  }

  private showError(message: string): void {
    this.errorLine.textContent = message;
    this.errorLine.hidden = false;
  }

  private clearError(): void {
    this.errorLine.hidden = true;
    this.errorLine.textContent = '';
  }

  private clearPendingTimer(): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
  }

  private clearPending(): void {
    this.clearPendingTimer();
    this.pendingDelete = null;
  }
}

export { SAVE_SLOTS };
