import { ANIMAL_CONFIG, SPECIES_CONFIG } from '../game/config';
import type { OrganismInfo, Simulation } from '../game/simulation';
import type { AnimalSpecies, SpeciesId } from '../game/types';
import { icon, speciesIcons } from './icons';

export interface InspectCallbacks {
  onFocusAnimal: (id: number) => void;
  onToggleTrails: () => void;
  onInspectPin: (id: number | null) => void;
}

type MeterKey = 'energy' | 'health' | 'injury' | 'venom';

interface MeterRefs {
  row: HTMLElement;
  bar: HTMLElement;
  value: HTMLElement;
}

const ROWS: Array<{ key: string; label: string }> = [
  { key: 'category', label: 'Category' },
  { key: 'state', label: 'State' },
  { key: 'activity', label: 'Activity cycle' },
  { key: 'diet', label: 'Diet' },
  { key: 'habitat', label: 'Habitat' },
  { key: 'growth', label: 'Growth' },
  { key: 'gestation', label: 'Gestation' },
  { key: 'group', label: 'Herd / pack' },
  { key: 'nest', label: 'Nest' },
  { key: 'goal', label: 'Current goal' },
  { key: 'threat', label: 'Threat level' },
  { key: 'age', label: 'Age' },
];

const pct = (value: number): string => `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;

function must<T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`EcoChain inspector element not found: ${selector}`);
  return element;
}

/**
 * Pinned organism inspector. The detail sheet is filled once per species and
 * then diffed on every UI tick, so live values never rebuild the DOM.
 */
export class InspectDetailView {
  private readonly root: HTMLElement;
  private readonly sim: Simulation;
  private readonly cb: InspectCallbacks;
  private readonly iconWrap: HTMLElement;
  private readonly title: HTMLElement;
  private readonly kind: HTMLElement;
  private readonly sub: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly traitsSection: HTMLElement;
  private readonly traits: HTMLElement;
  private readonly memorySection: HTMLElement;
  private readonly memoryList: HTMLElement;
  private readonly memoryCount: HTMLElement;
  private readonly trailsButton: HTMLButtonElement;
  private readonly trailsLabel: HTMLElement;
  private readonly meters = {} as Record<MeterKey, MeterRefs>;
  private readonly cells = new Map<string, HTMLElement>();
  private pinnedId: number | null = null;
  private pinnedSpecies: SpeciesId | null = null;
  private pinnedKind: 'animal' | 'plant' = 'animal';
  private lastTraits: string | null = null;
  private lastMemory: string | null = null;

  constructor(root: HTMLElement, sim: Simulation, cb: InspectCallbacks) {
    this.root = root;
    this.sim = sim;
    this.cb = cb;

    this.iconWrap = must(root, '#detail-icon');
    this.title = must(root, '#detail-title');
    this.kind = must(root, '#detail-kind');
    this.sub = must(root, '#detail-sub');
    this.grid = must(root, '#detail-grid');
    this.traitsSection = must(root, '#detail-traits-section');
    this.traits = must(root, '#detail-traits');
    this.memorySection = must(root, '#detail-memory-section');
    this.memoryList = must(root, '#detail-memory');
    this.memoryCount = must(root, '#detail-memory-count');
    this.trailsButton = must<HTMLButtonElement>(root, '#detail-trails');
    this.trailsLabel = must(root, '#detail-trails-label');

    for (const key of ['energy', 'health', 'injury', 'venom'] as MeterKey[]) {
      const row = must(root, `[data-meter="${key}"]`);
      this.meters[key] = {
        row,
        bar: must(row, '.meter-track i'),
        value: must(row, '.meter-value'),
      };
    }

    must(root, '#detail-close').addEventListener('click', () => this.close());
    must(root, '#detail-close-x').addEventListener('click', () => this.close());
    must(root, '#detail-follow').addEventListener('click', () => {
      if (this.pinnedId !== null) this.cb.onFocusAnimal(this.pinnedId);
    });
    this.trailsButton.addEventListener('click', () => this.cb.onToggleTrails());
    this.setTrailsEnabled(false);
  }

  get pinned(): number | null {
    return this.pinnedId;
  }

  show(info: OrganismInfo): void {
    const speciesChanged = this.pinnedSpecies !== info.species || this.pinnedKind !== info.kind;
    this.pinnedId = info.id;
    this.pinnedKind = info.kind;
    if (speciesChanged) {
      this.pinnedSpecies = info.species;
      this.buildHeader(info);
      this.buildGrid(info);
    }
    this.root.hidden = false;
    this.root.classList.add('open');
    this.root.setAttribute('aria-hidden', 'false');
    this.apply(info);
  }

  hide(notify = false): void {
    const wasOpen = !this.root.hidden;
    this.root.hidden = true;
    this.root.classList.remove('open');
    this.root.setAttribute('aria-hidden', 'true');
    this.pinnedId = null;
    this.pinnedSpecies = null;
    if (notify && wasOpen) this.cb.onInspectPin(null);
  }

  /** Called from the UI tick: re-reads the animal and hides when it is gone. */
  update(): void {
    if (this.pinnedId === null) return;
    if (this.pinnedKind !== 'animal') return;
    const info = this.sim.inspectAnimal(this.pinnedId);
    if (!info) {
      this.hide(true);
      return;
    }
    this.apply(info);
  }

  setTrailsEnabled(enabled: boolean): void {
    this.trailsButton.classList.toggle('active', enabled);
    this.trailsButton.setAttribute('aria-pressed', String(enabled));
    const label = enabled ? 'Trails on' : 'Trails off';
    if (this.trailsLabel.textContent !== label) this.trailsLabel.textContent = label;
  }

  private close(): void {
    this.hide(false);
    this.cb.onInspectPin(null);
  }

  private buildHeader(info: OrganismInfo): void {
    const config = SPECIES_CONFIG[info.species];
    this.iconWrap.style.setProperty('--detail-color', config.color);
    this.iconWrap.style.setProperty('--detail-ink', config.darkColor);
    this.iconWrap.innerHTML = icon(speciesIcons[info.species]);
    this.title.textContent = info.label;
    this.kind.textContent = info.kind === 'animal' ? 'Animal' : 'Plant';
  }

  private buildGrid(info: OrganismInfo): void {
    this.grid.replaceChildren();
    this.cells.clear();
    const hideForPlant = new Set(['gestation', 'group', 'nest', 'goal']);
    for (const row of ROWS) {
      const dt = document.createElement('dt');
      dt.textContent = row.label;
      const dd = document.createElement('dd');
      dd.dataset.field = row.key;
      if (info.kind === 'plant' && hideForPlant.has(row.key)) {
        dt.hidden = true;
        dd.hidden = true;
      }
      this.grid.append(dt, dd);
      this.cells.set(row.key, dd);
    }
    const energy = this.meters.energy.row;
    energy.hidden = info.kind !== 'animal';
  }

  private apply(info: OrganismInfo): void {
    const detail = info.detail;
    this.sub.textContent = info.sublabel;
    this.set('category', detail.category);
    this.set('state', detail.stateLabel);
    this.set('activity', detail.activity);
    this.set('diet', detail.diet);
    this.set('habitat', detail.habitat);
    this.set('growth', detail.sexlessNote);
    this.set(
      'gestation',
      detail.gestation > 0 ? `${detail.gestation.toFixed(2)} days · expecting` : '—',
    );
    const groupTarget =
      info.kind === 'animal' ? ANIMAL_CONFIG[info.species as AnimalSpecies].groupSize : 1;
    this.set(
      'group',
      detail.groupSize > 0
        ? groupTarget > 1
          ? `${detail.groupSize} nearby · target ${groupTarget}`
          : `${detail.groupSize} nearby · solitary`
        : '—',
    );
    this.set('nest', detail.nest);
    this.set('goal', detail.goal);
    this.set('threat', detail.threatLevel);
    const lifespan =
      info.kind === 'animal' ? ANIMAL_CONFIG[info.species as AnimalSpecies] : null;
    this.set(
      'age',
      lifespan
        ? `${info.age.toFixed(1)} days of ~${Math.round(lifespan.lifespanMin)}–${Math.round(lifespan.lifespanMax)}`
        : `${info.age.toFixed(1)} days`,
    );

    this.setMeter('energy', info.energy ?? 0);
    this.setMeter('health', info.health);
    this.setMeter('injury', detail.injury);
    this.setMeter('venom', detail.venom);

    const traitsKey = detail.traits.join('|');
    if (traitsKey !== this.lastTraits) {
      this.lastTraits = traitsKey;
      this.traits.replaceChildren();
      if (detail.traits.length === 0) {
        const chip = document.createElement('span');
        chip.className = 'chip chip-muted';
        chip.textContent = 'No special traits';
        this.traits.append(chip);
      } else {
        for (const trait of detail.traits) {
          const chip = document.createElement('span');
          chip.className = 'chip';
          chip.textContent = trait;
          this.traits.append(chip);
        }
      }
      this.traitsSection.hidden = false;
    }

    const memoryKey = detail.memory.join('|');
    if (memoryKey !== this.lastMemory) {
      this.lastMemory = memoryKey;
      this.memoryList.replaceChildren();
      for (const entry of detail.memory) {
        const [kind, rest] = entry.split(' at ');
        const item = document.createElement('li');
        const subject = document.createElement('strong');
        subject.textContent = kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : 'Place';
        const where = document.createElement('span');
        where.textContent = rest ?? entry;
        item.append(subject, where);
        this.memoryList.append(item);
      }
      this.memorySection.hidden = detail.memory.length === 0;
      this.memoryCount.textContent = detail.memory.length > 0 ? `· ${detail.memory.length}` : '';
    }
  }

  private set(key: string, value: string): void {
    const cell = this.cells.get(key);
    if (cell && cell.textContent !== value) cell.textContent = value;
  }

  private setMeter(key: MeterKey, value: number): void {
    const meter = this.meters[key];
    const label = pct(value);
    if (meter.value.textContent !== label) meter.value.textContent = label;
    const width = `${Math.max(0, Math.min(100, value * 100))}%`;
    if (meter.bar.style.width !== width) meter.bar.style.width = width;
  }
}
