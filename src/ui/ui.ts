import {
  ANIMAL_CONFIG,
  BIOMES,
  BIOME_ORDER,
  SPECIES_CONFIG,
  SPECIES_GROUPS,
  SPECIES_ORDER,
  WEATHER,
} from '../game/config';
import type {
  DeathTally,
  DisasterType,
  EventKind,
  SimSnapshot,
  SpeciesId,
  ToolId,
  Weather,
} from '../game/types';
import type { OrganismInfo, Simulation } from '../game/simulation';
import { WATER_BODIES, coastlinePoints, waterBodyPoints } from '../game/world';
import { clamp } from '../game/random';
import type { Camera } from '../render/camera';
import type { EcoUIHandle, SaveState, ToastTone, UICallbacks } from './contract';
import { PopulationChart } from './chart';
import type { ChartMode, SeriesGroup } from './chart';
import { icon, setIconElements, speciesIcons, weatherIcons } from './icons';
import type { IconName } from './icons';
import { FoodWebView } from './foodweb';
import { TimelineView } from './timeline';
import { SaveSlotsView } from './saves';
import { InspectDetailView } from './inspector';

interface PopRefs {
  count: HTMLElement;
  trend: HTMLElement;
  bar: HTMLElement;
}

interface EnvRefs {
  value: HTMLElement;
  bar: HTMLElement;
}

const HINT_KEY = 'ecochain.hint.v1';
const CULL_MIN = 60;
const CULL_MAX = 220;
const CULL_STEP = 20;

const TOOL_KEYS: Record<ToolId, string> = {
  grass: 'G',
  bush: 'B',
  tree: 'T',
  mushroom: 'M',
  rabbit: 'R',
  deer: 'D',
  elephant: 'L',
  wolf: 'W',
  tiger: 'Y',
  bear: 'N',
  snake: 'S',
  crocodile: 'C',
  seedbird: 'K',
  hawk: 'V',
  erase: 'E',
  inspect: 'I',
  cull: 'X',
  pan: 'H',
};

const UTILITY_TOOLS: Array<{ id: 'erase' | 'inspect' | 'cull' | 'pan'; label: string; icon: IconName; hint: string }> = [
  { id: 'erase', label: 'Remove', icon: 'eraser', hint: 'Remove the single organism under the pointer' },
  { id: 'inspect', label: 'Inspect', icon: 'inspect', hint: 'Select a creature to pin its live details' },
  { id: 'cull', label: 'Cull', icon: 'cull', hint: 'Clear every organism inside the radius' },
  { id: 'pan', label: 'Explore', icon: 'hand', hint: 'Drag to explore the island' },
];

const SPECIES_ROLE: Record<SpeciesId, string> = {
  grass: 'Meadow',
  bush: 'Shrub',
  tree: 'Canopy',
  mushroom: 'Fungi',
  rabbit: 'Grazer',
  deer: 'Browser',
  elephant: 'Megaherbivore',
  wolf: 'Pack hunter',
  tiger: 'Apex cat',
  bear: 'Omnivore',
  snake: 'Venomous',
  crocodile: 'Aquatic',
  seedbird: 'Seed eater',
  hawk: 'Raptor',
};

const DISASTER_ORDER: DisasterType[] = ['fire', 'drought', 'flood', 'disease', 'heat', 'cold', 'landslide', 'earthquake'];

const DISASTER_INFO: Record<DisasterType, { name: string; icon: IconName; description: string; effect: string }> = {
  fire: {
    name: 'Wildfire',
    icon: 'flame',
    description: 'A spark catches in dry grass. Flames spread through fuel and wind, then leave ash and scorched ground.',
    effect: 'Burns plants · harms wildlife · enriches soil',
  },
  drought: {
    name: 'Drought',
    icon: 'drought',
    description: 'The sky stays clear while soil moisture drains away. Meadows yellow, bushes falter, and animals weaken.',
    effect: 'Drains water · stunts growth · stresses animals',
  },
  flood: {
    name: 'Flood',
    icon: 'flood',
    description: 'Waters climb over the lowlands. Plants and animals caught below the waterline struggle to survive.',
    effect: 'Submerges low ground · drowns life · leaves silt',
  },
  disease: {
    name: 'Disease',
    icon: 'disease',
    description: 'A sickness takes hold in one herd. It passes between animals of the same species when they come close.',
    effect: 'Spreads by contact · drains health · culls herds',
  },
  heat: {
    name: 'Heatwave',
    icon: 'heat',
    description: 'A stalled sun bakes the island. Shade becomes the only refuge and shallow water begins to vanish.',
    effect: 'Raises temperature · dries soil · exhausts herds',
  },
  cold: {
    name: 'Cold snap',
    icon: 'cold',
    description: 'A killing cold rolls in from the sea. Growth stalls, insects vanish, and thin-blooded animals falter.',
    effect: 'Lowers temperature · stalls growth · chills wildlife',
  },
  landslide: {
    name: 'Landslide',
    icon: 'landslide',
    description: 'A steep slope gives way. Rock and soil roar downhill, burying whatever lives in the path.',
    effect: 'Buries slopes · scars ground · injures life',
  },
  earthquake: {
    name: 'Earthquake',
    icon: 'earthquake',
    description: 'The ground bucks and cracks. Nests collapse, herds scatter and the island keeps the scar for seasons.',
    effect: 'Shakes the island · scatters herds · opens scars',
  },
};

const DEATH_CAUSES: Array<[keyof DeathTally, string]> = [
  ['age', 'old age'],
  ['starvation', 'starvation'],
  ['predation', 'predation'],
  ['disease', 'disease'],
  ['fire', 'fire'],
  ['flood', 'flood'],
  ['heat', 'heat'],
  ['cold', 'cold'],
  ['landslide', 'landslide'],
  ['earthquake', 'quake'],
  ['injury', 'injury'],
  ['culled', 'culled'],
  ['unknown', 'unknown'],
];

const COMPASS = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
const CHART_TABS: Array<{ id: ChartMode; label: string; hint: string }> = [
  { id: 'animals', label: 'Wildlife', hint: 'Animal populations on one scale' },
  { id: 'plants', label: 'Flora', hint: 'Plant populations on one scale' },
  { id: 'both', label: 'Both', hint: 'Animals on the left axis, plants on the right' },
];

function windCompass(angle: number): string {
  const turns = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const index = Math.round(turns / (Math.PI / 4)) % 8;
  return COMPASS[index] ?? 'E';
}

function windNote(strength: number): string {
  if (strength < 0.25) return 'Barely a breeze';
  if (strength < 0.5) return 'Light breeze';
  if (strength < 0.75) return 'Steady wind';
  return 'Strong gusts';
}

export class EcoUI implements EcoUIHandle {
  readonly sim: Simulation;
  readonly camera: Camera;
  private readonly callbacks: UICallbacks;
  private readonly chart: PopulationChart;
  private readonly inspector: InspectDetailView;

  private activeTool: ToolId = 'pan';
  private statsOpen = false;
  private latestSnapshot: SimSnapshot | null = null;
  private lastPanelUpdate = 0;
  private lastChartUpdate = 0;
  private lastChartSignature = '';
  private lastMinimapUpdate = 0;
  private lastMinimapSignature = '';
  private lastEventSignature = '';
  private lastPlayIcon: IconName | null = null;
  private weatherIconFor: Weather | null = null;
  private disasterIconFor: DisasterType | null = null;
  private statsNotification = false;
  private saveState: SaveState = 'saved';
  private saveDetail = '';
  private trailsEnabled = false;
  private cullRadius = 120;
  private toastTimers = new Set<number>();
  private foodWebView: FoodWebView | null = null;
  private timelineView: TimelineView | null = null;
  private saveView: SaveSlotsView | null = null;
  private modalReturnFocus: HTMLElement | null = null;
  private readonly popRefs = new Map<SpeciesId, PopRefs>();
  private readonly envRefs = new Map<string, EnvRefs>();
  private readonly vitalRefs = new Map<string, HTMLElement>();
  private windDegrees = -1;

  private readonly el: {
    brandMark: HTMLElement;
    dateLabel: HTMLElement;
    yearLabel: HTMLElement;
    clockLabel: HTMLElement;
    daynightLabel: HTMLElement;
    sunOrb: HTMLElement;
    playBtn: HTMLButtonElement;
    playIcon: HTMLElement;
    speedSegment: HTMLElement;
    speedButtons: HTMLButtonElement[];
    speedCycle: HTMLButtonElement;
    speedCycleLabel: HTMLElement;
    weatherChip: HTMLButtonElement;
    weatherChipIcon: HTMLElement;
    weatherChipLabel: HTMLElement;
    statsToggle: HTMLButtonElement;
    statsPanel: HTMLElement;
    statsClose: HTMLButtonElement;
    sheetBackdrop: HTMLElement;
    lifeTools: HTMLElement;
    utilityTools: HTMLElement;
    toolScroll: HTMLElement;
    cullControl: HTMLElement;
    cullSlider: HTMLInputElement;
    cullValue: HTMLElement;
    cullMinus: HTMLButtonElement;
    cullPlus: HTMLButtonElement;
    weatherOptions: HTMLElement;
    disasterBtn: HTMLButtonElement;
    hintCard: HTMLElement;
    hintClose: HTMLButtonElement;
    activeDisaster: HTMLElement;
    activeDisasterIcon: HTMLElement;
    activeDisasterName: HTMLElement;
    activeDisasterStatus: HTMLElement;
    panelWeatherBadge: HTMLElement;
    panelTrails: HTMLButtonElement;
    panelTrailsLabel: HTMLElement;
    panelFoodweb: HTMLButtonElement;
    panelTimeline: HTMLButtonElement;
    populationTotal: HTMLElement;
    popList: HTMLElement;
    chartRange: HTMLElement;
    chartTabs: HTMLElement;
    chartLegend: HTMLElement;
    chartTooltip: HTMLElement;
    envGrid: HTMLElement;
    envWind: HTMLElement;
    windArrow: HTMLElement;
    windLabel: HTMLElement;
    windNote: HTMLElement;
    biomeLegend: HTMLElement;
    environmentSeason: HTMLElement;
    vitalGrid: HTMLElement;
    eventList: HTMLElement;
    eventsAll: HTMLButtonElement;
    statsNotif: HTMLElement;
    inspectCard: HTMLElement;
    inspectIcon: HTMLElement;
    inspectTitle: HTMLElement;
    inspectMeta: HTMLElement;
    inspectExtra: HTMLElement;
    toastStack: HTMLElement;
    modalBackdrop: HTMLElement;
    modal: HTMLElement;
    minimap: HTMLCanvasElement;
    zoomIn: HTMLButtonElement;
    zoomOut: HTMLButtonElement;
    cameraFit: HTMLButtonElement;
    menuBtn: HTMLButtonElement;
  };

  constructor(sim: Simulation, camera: Camera, callbacks: UICallbacks) {
    this.sim = sim;
    this.camera = camera;
    this.callbacks = callbacks;
    this.el = {
      brandMark: this.must('#brand-mark'),
      dateLabel: this.must('#date-label'),
      yearLabel: this.must('#year-label'),
      clockLabel: this.must('#clock-label'),
      daynightLabel: this.must('#daynight-label'),
      sunOrb: this.must('#sun-orb'),
      playBtn: this.must<HTMLButtonElement>('#play-btn'),
      playIcon: this.must('#play-icon'),
      speedSegment: this.must('#speed-segment'),
      speedButtons: Array.from(document.querySelectorAll<HTMLButtonElement>('[data-speed]')),
      speedCycle: this.must<HTMLButtonElement>('#speed-cycle'),
      speedCycleLabel: this.must('#speed-cycle-label'),
      weatherChip: this.must<HTMLButtonElement>('#weather-chip'),
      weatherChipIcon: this.must('#weather-chip-icon'),
      weatherChipLabel: this.must('#weather-chip-label'),
      statsToggle: this.must<HTMLButtonElement>('#stats-toggle'),
      statsPanel: this.must('#stats-panel'),
      statsClose: this.must<HTMLButtonElement>('#stats-close'),
      sheetBackdrop: this.must('#sheet-backdrop'),
      lifeTools: this.must('#life-tools'),
      utilityTools: this.must('#utility-tools'),
      toolScroll: this.must('#tool-scroll'),
      cullControl: this.must('#cull-control'),
      cullSlider: this.must<HTMLInputElement>('#cull-radius'),
      cullValue: this.must('#cull-radius-value'),
      cullMinus: this.must<HTMLButtonElement>('#cull-radius-down'),
      cullPlus: this.must<HTMLButtonElement>('#cull-radius-up'),
      weatherOptions: this.must('#weather-options'),
      disasterBtn: this.must<HTMLButtonElement>('#disaster-btn'),
      hintCard: this.must('#hint-card'),
      hintClose: this.must<HTMLButtonElement>('#hint-close'),
      activeDisaster: this.must('#active-disaster'),
      activeDisasterIcon: this.must('#active-disaster-icon'),
      activeDisasterName: this.must('#active-disaster-name'),
      activeDisasterStatus: this.must('#active-disaster-status'),
      panelWeatherBadge: this.must('#panel-weather-badge'),
      panelTrails: this.must<HTMLButtonElement>('#panel-trails'),
      panelTrailsLabel: this.must('#panel-trails-label'),
      panelFoodweb: this.must<HTMLButtonElement>('#panel-foodweb'),
      panelTimeline: this.must<HTMLButtonElement>('#panel-timeline'),
      populationTotal: this.must('#population-total'),
      popList: this.must('#pop-list'),
      chartRange: this.must('#chart-range'),
      chartTabs: this.must('#chart-tabs'),
      chartLegend: this.must('#chart-legend'),
      chartTooltip: this.must('#chart-tooltip'),
      envGrid: this.must('#env-grid'),
      envWind: this.must('#env-wind'),
      windArrow: this.must('#wind-arrow'),
      windLabel: this.must('#wind-label'),
      windNote: this.must('#wind-note'),
      biomeLegend: this.must('#biome-legend'),
      environmentSeason: this.must('#environment-season'),
      vitalGrid: this.must('#vital-grid'),
      eventList: this.must('#event-list'),
      eventsAll: this.must<HTMLButtonElement>('#events-all'),
      statsNotif: this.must('#stats-notif'),
      inspectCard: this.must('#inspect-card'),
      inspectIcon: this.must('#inspect-icon'),
      inspectTitle: this.must('#inspect-title'),
      inspectMeta: this.must('#inspect-meta'),
      inspectExtra: this.must('#inspect-extra'),
      toastStack: this.must('#toast-stack'),
      modalBackdrop: this.must('#modal-backdrop'),
      modal: this.must('#modal'),
      minimap: this.must<HTMLCanvasElement>('#minimap-canvas'),
      zoomIn: this.must<HTMLButtonElement>('#zoom-in'),
      zoomOut: this.must<HTMLButtonElement>('#zoom-out'),
      cameraFit: this.must<HTMLButtonElement>('#camera-fit'),
      menuBtn: this.must<HTMLButtonElement>('#menu-btn'),
    };

    setIconElements(document);
    this.el.brandMark.innerHTML = icon('leaf');
    this.el.playIcon.innerHTML = icon('pause');
    this.lastPlayIcon = 'pause';

    this.inspector = new InspectDetailView(this.must('#inspect-detail'), sim, {
      onFocusAnimal: (id) => this.callbacks.onFocusAnimal(id),
      onToggleTrails: () => this.callbacks.onToggleTrails(),
      onInspectPin: (id) => this.callbacks.onInspectPin(id),
    });

    this.buildTools();
    this.buildWeatherOptions();
    this.buildPopulationList();
    this.buildBiomeLegend();
    this.buildEnvironmentGrid();
    this.buildVitalGrid();
    this.buildChartTabs();
    this.chart = new PopulationChart(this.must<HTMLCanvasElement>('#history-chart'), this.el.chartTooltip, () =>
      this.refreshLegend(),
    );
    this.refreshLegend();
    this.bindEvents();
    this.setActiveTool('pan');
    this.setCullRadius(this.cullRadius);
    this.setTrailsEnabled(false);
    this.setStatsOpen(window.innerWidth >= 1120, false);
    this.syncControls();
    this.chart.draw([]);
    this.update(performance.now(), true);
    this.applySaveStateToMenu();
    this.initialiseHint();
    this.drawMinimap(true);
  }

  // ── Contract methods ───────────────────────────────────────────────

  update(now: number, force = false): void {
    if (force || now - this.lastPanelUpdate > 200) {
      this.lastPanelUpdate = now;
      this.renderPanel();
      this.inspector.update();
    }
    if (this.statsOpen && (force || now - this.lastChartUpdate > 900)) {
      const history = this.latestSnapshot?.history ?? [];
      const last = history[history.length - 1];
      const signature = `${history.length}:${last ? last.time : 0}`;
      if (force || signature !== this.lastChartSignature) {
        this.lastChartSignature = signature;
        this.lastChartUpdate = now;
        this.chart.draw(history);
      }
    }
    if (force || now - this.lastMinimapUpdate > 240) {
      this.lastMinimapUpdate = now;
      this.drawMinimap(force);
    }
  }

  setActiveTool(tool: ToolId): void {
    this.activeTool = tool;
    document.querySelectorAll<HTMLButtonElement>('button[data-tool]').forEach((button) => {
      const isActive = button.dataset.tool === tool;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    });
    this.el.cullControl.hidden = tool !== 'cull';
    const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas');
    if (canvas) {
      canvas.style.cursor =
        tool === 'pan' ? 'grab' : tool === 'erase' ? 'cell' : tool === 'inspect' ? 'help' : 'crosshair';
    }
    this.hideInspect();
    this.revealActiveTool(tool);
  }

  getActiveTool(): ToolId {
    return this.activeTool;
  }

  showInspect(info: OrganismInfo | null, screenX: number, screenY: number): void {
    if (!info || window.innerWidth < 760) {
      this.hideInspect();
      return;
    }
    const cfg = SPECIES_CONFIG[info.species];
    this.el.inspectIcon.style.setProperty('--inspect-color', cfg.accent);
    this.el.inspectIcon.innerHTML = icon(speciesIcons[info.species]);
    this.setText(this.el.inspectTitle, info.label);
    this.setText(this.el.inspectMeta, info.sublabel);
    const extra =
      info.kind === 'plant'
        ? `${info.detail.activity} · ${info.detail.category}`
        : `${info.detail.activity} · ${info.detail.threatLevel} threat · click to pin`;
    this.setText(this.el.inspectExtra, extra);
    this.el.inspectCard.hidden = false;
    const width = 244;
    const height = 92;
    const left = Math.min(window.innerWidth - width - 14, Math.max(14, screenX + 22));
    const top = Math.min(window.innerHeight - height - 14, Math.max(82, screenY + 22));
    this.el.inspectCard.style.left = `${left}px`;
    this.el.inspectCard.style.top = `${top}px`;
  }

  hideInspect(): void {
    this.el.inspectCard.hidden = true;
  }

  showInspectDetail(info: OrganismInfo): void {
    this.inspector.show(info);
  }

  hideInspectDetail(): void {
    this.inspector.hide(false);
  }

  showToast(message: string, tone: ToastTone = 'info'): void {
    const toast = document.createElement('div');
    toast.className = `toast toast-${tone}`;
    const iconName: IconName =
      tone === 'success' ? 'sparkle' : tone === 'error' ? 'info' : tone === 'disaster' ? 'flame' : 'leaf';
    const iconWrap = document.createElement('span');
    iconWrap.className = 'toast-icon';
    iconWrap.innerHTML = icon(iconName);
    const text = document.createElement('span');
    text.textContent = message;
    toast.append(iconWrap, text);
    this.el.toastStack.append(toast);
    while (this.el.toastStack.children.length > 4) {
      this.el.toastStack.removeChild(this.el.toastStack.firstElementChild as Element);
    }
    const timeout = window.setTimeout(() => {
      toast.classList.add('leaving');
      const remove = window.setTimeout(() => {
        toast.remove();
        this.toastTimers.delete(remove);
      }, 280);
      this.toastTimers.add(remove);
      this.toastTimers.delete(timeout);
    }, 3500);
    this.toastTimers.add(timeout);
  }

  setSaveState(state: SaveState, detail = ''): void {
    const previous = this.saveState;
    this.saveState = state;
    this.saveDetail = detail;
    this.applySaveStateToMenu();
    this.saveView?.setSaveState();
    if (state === 'error' && previous !== 'error') {
      this.showToast(detail || 'Autosave could not reach local storage.', 'error');
    }
  }

  setTrailsEnabled(enabled: boolean): void {
    this.trailsEnabled = enabled;
    this.inspector.setTrailsEnabled(enabled);
    this.el.panelTrails.classList.toggle('active', enabled);
    this.el.panelTrails.setAttribute('aria-pressed', String(enabled));
    this.setText(this.el.panelTrailsLabel, enabled ? 'Trails on' : 'Trails');
    this.applyTrailsToMenu();
  }

  setCullRadius(radius: number): void {
    const next = clamp(Math.round(radius), CULL_MIN, CULL_MAX);
    this.cullRadius = next;
    const value = String(next);
    if (this.el.cullSlider.value !== value) this.el.cullSlider.value = value;
    this.setText(this.el.cullValue, `${next}`);
    this.el.cullSlider.setAttribute('aria-valuetext', `${next} pixels`);
  }

  dismissHint(remember = true): void {
    this.el.hintCard.classList.add('hidden');
    if (remember) {
      try {
        window.localStorage.setItem(HINT_KEY, '1');
      } catch {
        // Browsing in strict privacy mode can disable storage; the tip still dismisses for this session.
      }
    }
  }

  showHint(): void {
    this.el.hintCard.classList.remove('hidden');
  }

  // ── Panel control ──────────────────────────────────────────────────

  setStatsOpen(open: boolean, userInitiated = true): void {
    this.statsOpen = open;
    this.el.statsPanel.classList.toggle('open', open);
    this.el.statsPanel.setAttribute('aria-hidden', String(!open));
    this.el.statsToggle.classList.toggle('active', open);
    this.el.statsToggle.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('stats-open', open);
    if (open) {
      this.statsNotification = false;
      this.el.statsNotif.hidden = true;
      this.lastChartSignature = '';
      if (userInitiated) {
        this.lastPanelUpdate = 0;
        this.lastChartUpdate = 0;
      }
    }
    this.updateBackdrop();
    if (open && window.innerWidth <= 980) {
      const first = this.el.statsPanel.querySelector<HTMLButtonElement>('button');
      if (userInitiated) window.setTimeout(() => first?.focus({ preventScroll: true }), 240);
    }
    if (userInitiated) this.renderPanel();
  }

  // ── Modal pages ────────────────────────────────────────────────────

  openWeatherMenu(): void {
    const current = this.sim.weather;
    const cards = (Object.keys(WEATHER) as Weather[])
      .map((weather) => {
        const info = WEATHER[weather];
        return `
          <button class="weather-modal-card ${weather === current ? 'active' : ''}" data-weather-choice="${weather}" type="button">
            <span class="weather-modal-icon weather-${weather}">${icon(weatherIcons[weather])}</span>
            <span class="weather-modal-copy">
              <strong>${info.label}${weather === current ? ' · now' : ''}</strong>
              <small>${info.description}</small>
            </span>
          </button>`;
      })
      .join('');
    this.openModal(`
      <div class="modal-head">
        <div>
          <span class="eyebrow">Island atmosphere</span>
          <h2 id="modal-title">Choose the weather</h2>
        </div>
        <button class="icon-btn small" data-modal-close type="button" aria-label="Close">${icon('close')}</button>
      </div>
      <p class="modal-lede">Weather is a sandbox control, not a forecast. Light, rain, fog and wind all feed into the simulation.</p>
      <div class="weather-modal-grid">${cards}</div>
      <div class="modal-footnote">${icon('info')} <span>Clear skies dry the soil. Rain feeds plants and dampens fire. Wind spreads flames. Fog slows growth.</span></div>
    `);
    this.el.modal.querySelectorAll<HTMLButtonElement>('[data-weather-choice]').forEach((button) => {
      button.addEventListener('click', () => {
        const weather = button.dataset.weatherChoice as Weather;
        this.closeModal();
        this.callbacks.onWeatherChange(weather);
      });
    });
  }

  openDisasterMenu(): void {
    const active = this.sim.disaster;
    const cards = DISASTER_ORDER.map((type) => {
      const info = DISASTER_INFO[type];
      const activeCard = active?.type === type;
      return `
        <button class="disaster-card${activeCard ? ' is-active-disaster' : ''}" data-disaster-type="${type}" type="button" ${active ? 'disabled' : ''}>
          <span class="disaster-card-icon disaster-${type}">${icon(info.icon)}</span>
          <span class="disaster-card-copy">
            <strong>${info.name}${activeCard ? ' · running' : ''}</strong>
            <small>${info.description}</small>
            <em>${info.effect}</em>
          </span>
          <span class="disaster-card-arrow">${icon('chevron')}</span>
        </button>`;
    }).join('');
    this.openModal(
      `
      <div class="modal-head">
        <div>
          <span class="eyebrow">Nature, untamed</span>
          <h2 id="modal-title">Release a disaster</h2>
        </div>
        <button class="icon-btn small" data-modal-close type="button" aria-label="Close">${icon('close')}</button>
      </div>
      <p class="modal-lede">Nothing on this island erupts on its own. Every one of these eight forces is yours to release — and then the ecosystem answers on its own terms.</p>
      ${
        active
          ? `<div class="modal-warning">${icon('info')} <span>A <strong>${DISASTER_INFO[active.type].name.toLowerCase()}</strong> is still unfolding. Let it finish before releasing another force.</span></div>`
          : ''
      }
      <div class="disaster-grid">${cards}</div>
      <div class="modal-footnote">${icon('clock')} <span>Speed up time to watch a disaster play out, or pause to study the island mid-event.</span></div>
      `,
      true,
    );
    this.el.modal.querySelectorAll<HTMLButtonElement>('[data-disaster-type]').forEach((button) => {
      button.addEventListener('click', () => {
        const type = button.dataset.disasterType as DisasterType;
        this.closeModal();
        this.callbacks.onDisaster(type);
      });
    });
  }

  openMenu(): void {
    const calendar = this.sim.getCalendar();
    const snapshot = this.latestSnapshot;
    const saveLabel = saveStateText(this.saveState, this.sim.lastAutosavedAt, this.saveDetail);
    this.openModal(`
      <div class="modal-head">
        <div>
          <span class="eyebrow">Island menu</span>
          <h2 id="modal-title">EcoChain</h2>
        </div>
        <button class="icon-btn small" data-modal-close type="button" aria-label="Close">${icon('close')}</button>
      </div>
      <div class="menu-snapshot">
        <div><span>${calendar.seasonName} · ${calendar.monthName} ${calendar.dayOfMonth}</span><strong>Year ${calendar.year}</strong></div>
        <div><span>Living here now</span><strong>${snapshot?.totalPlants ?? 0} plants · ${snapshot?.totalAnimals ?? 0} animals</strong></div>
        <div><span>Simulation</span><strong>${this.sim.paused ? 'Paused' : `${this.sim.speed}× speed`} · ${WEATHER[this.sim.weather].short}</strong></div>
      </div>
      <div class="menu-actions">
        <button class="menu-action" data-menu-action="help" type="button">
          <span class="menu-action-icon">${icon('info')}</span>
          <span><strong>How to play</strong><small>Controls, tools and ecology</small></span>
          <span class="menu-action-arrow">${icon('chevron')}</span>
        </button>
        <button class="menu-action" data-menu-action="save" type="button">
          <span class="menu-action-icon">${icon('save')}</span>
          <span><strong>Save &amp; load</strong><small data-save-detail>${saveLabel}</small></span>
          <span class="menu-action-arrow">${icon('chevron')}</span>
        </button>
        <button class="menu-action" data-menu-action="foodweb" type="button">
          <span class="menu-action-icon icon-web">${icon('foodweb')}</span>
          <span><strong>Food web</strong><small>Who eats whom, as a living diagram</small></span>
          <span class="menu-action-arrow">${icon('chevron')}</span>
        </button>
        <button class="menu-action" data-menu-action="timeline" type="button">
          <span class="menu-action-icon icon-note">${icon('timeline')}</span>
          <span><strong>Field notes</strong><small>Every birth, hunt and storm, by day</small></span>
          <span class="menu-action-arrow">${icon('chevron')}</span>
        </button>
        <button class="menu-action menu-toggle${this.trailsEnabled ? ' is-on' : ''}" data-menu-action="trails" type="button" aria-pressed="${this.trailsEnabled}">
          <span class="menu-action-icon icon-trails">${icon('trails')}</span>
          <span><strong>Movement trails</strong><small data-trails-state>${this.trailsEnabled ? 'On · dotted paths behind every animal' : 'Off · show where animals have been'}</small></span>
          <span class="menu-switch${this.trailsEnabled ? ' on' : ''}" aria-hidden="true"></span>
        </button>
        <div class="menu-split">
          <button class="menu-action compact" data-menu-action="weather" type="button">
            <span class="menu-action-icon">${icon(weatherIcons[this.sim.weather])}</span>
            <span><strong>Weather</strong><small>${WEATHER[this.sim.weather].label}</small></span>
          </button>
          <button class="menu-action compact danger-soft" data-menu-action="disaster" type="button">
            <span class="menu-action-icon">${icon('flame')}</span>
            <span><strong>Disasters</strong><small>Eight forces, never automatic</small></span>
          </button>
        </div>
        <button class="menu-action danger" data-menu-action="reset" type="button">
          <span class="menu-action-icon">${icon('reset')}</span>
          <span><strong>Begin a new island</strong><small>Erase this ecosystem and start fresh</small></span>
          <span class="menu-action-arrow">${icon('chevron')}</span>
        </button>
      </div>
      <div class="autosave-card">
        <span class="autosave-dot ${this.saveState === 'error' ? 'error' : ''}" data-autosave-dot></span>
        <div>
          <strong data-autosave-title>${this.saveState === 'error' ? 'Autosave paused' : 'Autosave is on'}</strong>
          <small data-autosave-text>${this.saveState === 'error' ? this.saveDetail || 'Local storage is unavailable.' : 'The island is saved locally every 10 seconds and when you close the page.'}</small>
        </div>
      </div>
      <div class="modal-footnote version-note">${icon('leaf')} <span>EcoChain v1.0 · a living sandbox. Simulations stop when this browser session ends.</span></div>
    `);
    this.applySaveStateToMenu();
    this.applyTrailsToMenu();
    this.bindMenuActions();
  }

  private openHelp(): void {
    const keys: Array<[string, string]> = [
      ['Space', 'pause'],
      ['1 2 4 8', 'speed'],
      ['F', 'fit island'],
      ['G', 'grass'],
      ['B', 'bush'],
      ['T', 'tree'],
      ['M', 'mushroom'],
      ['R', 'rabbit'],
      ['D', 'deer'],
      ['L', 'elephant'],
      ['W', 'wolf'],
      ['Y', 'tiger'],
      ['N', 'bear'],
      ['S', 'snake'],
      ['C', 'crocodile'],
      ['K', 'seedbird'],
      ['V', 'hawk'],
      ['E', 'remove'],
      ['I', 'inspect'],
      ['X', 'cull'],
      ['H', 'explore'],
    ];
    this.openModal(
      `
      <div class="modal-head">
        <div>
          <span class="eyebrow">Field guide</span>
          <h2 id="modal-title">How to play</h2>
        </div>
        <button class="icon-btn small" data-modal-close type="button" aria-label="Close">${icon('close')}</button>
      </div>
      <p class="modal-lede">EcoChain has no missions and no final score. Plant, hunt, weather the storms, and see what balance emerges.</p>
      <div class="guide-grid">
        <section>
          <h3>${icon('hand')} Move around</h3>
          <p><strong>Mouse:</strong> drag with the explore tool, scroll to zoom, right-drag with any tool to pan. Hover a creature for a summary and click it to pin the full inspector.</p>
          <p><strong>Touch:</strong> choose the explore tool to pan, or pinch to zoom and move. Tap the island to place the species in your hand.</p>
        </section>
        <section>
          <h3>${icon('grass')} Create and remove</h3>
          <p>The dock holds all fourteen species — grasses, bush and tree, fungi, herbivores, predators and birds — grouped so the island stays one tap away.</p>
          <p><strong>Remove</strong> deletes one organism, <strong>Cull</strong> clears a radius you choose with the slider, and <strong>Inspect</strong> pins a live detail sheet.</p>
        </section>
        <section>
          <h3>${icon('paw')} Read the island</h3>
          <p>The ecosystem panel tracks populations, the history chart, weather, wind, biomes and life cycles. <strong>Trails</strong> draws where animals have walked.</p>
          <p><strong>Food web</strong> shows the feeding links, and <strong>Field notes</strong> keeps every event, grouped by day.</p>
        </section>
        <section>
          <h3>${icon('flame')} Let nature answer</h3>
          <p>All eight disasters are player-triggered; nothing erupts on its own. Fire, floods, heat, cold, landslides and quakes alter water, soil, food and health.</p>
          <p><strong>Save &amp; load</strong> keeps the island in three manual slots plus the autosave, and can export or import a save file.</p>
        </section>
      </div>
      <div class="shortcut-table">
        ${keys.map(([key, label]) => `<span><kbd>${key}</kbd> ${label}</span>`).join('')}
      </div>
      <div class="modal-actions">
        <button class="btn btn-secondary" data-back-menu type="button">${icon('chevron')} Back to menu</button>
        <button class="btn btn-primary" data-modal-close type="button">Keep exploring</button>
      </div>
    `,
      true,
    );
    this.el.modal.querySelector<HTMLButtonElement>('[data-back-menu]')?.addEventListener('click', () => this.openMenu());
  }

  openSaveSlots(): void {
    this.openModal(
      `
      <div class="modal-head">
        <div>
          <span class="eyebrow">Keep the island</span>
          <h2 id="modal-title">Save &amp; load</h2>
        </div>
        <button class="icon-btn small" data-modal-close type="button" aria-label="Close">${icon('close')}</button>
      </div>
      <p class="modal-lede">One autosave and three manual slots live in this browser. Export a file to carry an island somewhere else.</p>
      <div id="save-root"></div>
      <div class="modal-actions">
        <button class="btn btn-secondary" data-modal-close type="button">Close</button>
      </div>
    `,
    );
    const root = this.el.modal.querySelector<HTMLElement>('#save-root');
    if (!root) return;
    this.saveView = new SaveSlotsView(root, {
      onSaveSlot: (slot) => this.callbacks.onSaveSlot(slot),
      onLoadSlot: (slot) => this.callbacks.onLoadSlot(slot),
      onDeleteSlot: (slot) => this.callbacks.onDeleteSlot(slot),
      onExport: () => this.callbacks.onExportSave(),
      onImportText: (text) => this.callbacks.onImportSave(text),
      notify: (message, tone) => this.showToast(message, tone),
      getSaveState: () => ({
        state: this.saveState,
        detail: this.saveDetail,
        savedAt: this.sim.lastAutosavedAt,
      }),
    });
  }

  openFoodWeb(): void {
    this.openModal(
      `
      <div class="modal-head">
        <div>
          <span class="eyebrow">Trophic map</span>
          <h2 id="modal-title">Food web</h2>
        </div>
        <button class="icon-btn small" data-modal-close type="button" aria-label="Close">${icon('close')}</button>
      </div>
      <p class="modal-lede">Links are derived from the same diet tables the simulation uses. Hover or focus a node to trace its links, then select it to pin the details.</p>
      <div id="foodweb-root"></div>
      <div class="modal-actions">
        <button class="btn btn-secondary" data-fw-refresh type="button">${icon('sparkle')} Refresh snapshot</button>
        <button class="btn btn-primary" data-modal-close type="button">Done</button>
      </div>
    `,
      true,
    );
    const root = this.el.modal.querySelector<HTMLElement>('#foodweb-root');
    this.el.modal.classList.add('fw-modal');
    if (root) this.foodWebView = new FoodWebView(root, this.sim);
    this.el.modal.querySelector<HTMLButtonElement>('[data-fw-refresh]')?.addEventListener('click', () => {
      this.foodWebView?.refresh();
    });
  }

  openTimeline(): void {
    this.openModal(
      `
      <div class="modal-head">
        <div>
          <span class="eyebrow">Every note</span>
          <h2 id="modal-title">Field notes</h2>
        </div>
        <button class="icon-btn small" data-modal-close type="button" aria-label="Close">${icon('close')}</button>
      </div>
      <p class="modal-lede">The island's own record, newest first. Filters count the whole history, not just what is on screen.</p>
      <div id="timeline-root"></div>
      <div class="modal-actions">
        <button class="btn btn-secondary" data-modal-close type="button">Close</button>
      </div>
    `,
      true,
    );
    const root = this.el.modal.querySelector<HTMLElement>('#timeline-root');
    if (root) this.timelineView = new TimelineView(root, this.sim.events);
  }

  private openResetConfirm(): void {
    this.openModal(`
      <div class="modal-head">
        <div>
          <span class="eyebrow">A clean slate</span>
          <h2 id="modal-title">Begin a new island?</h2>
        </div>
        <button class="icon-btn small" data-modal-close type="button" aria-label="Close">${icon('close')}</button>
      </div>
      <p class="modal-lede">This will replace the current ecosystem and erase its autosave. The island layout is always the same; every living thing will be new.</p>
      <div class="modal-actions">
        <button class="btn btn-secondary" data-modal-close type="button">Keep this island</button>
        <button class="btn btn-danger" data-confirm-reset type="button">${icon('reset')} Begin anew</button>
      </div>
    `);
    this.el.modal.querySelector<HTMLButtonElement>('[data-confirm-reset]')?.addEventListener('click', () => {
      this.closeModal();
      this.callbacks.onReset();
    });
  }

  private bindMenuActions(): void {
    this.el.modal.querySelectorAll<HTMLButtonElement>('[data-menu-action]').forEach((button) => {
      button.addEventListener('click', () => {
        switch (button.dataset.menuAction) {
          case 'help':
            this.openHelp();
            break;
          case 'save':
            this.openSaveSlots();
            break;
          case 'foodweb':
            this.openFoodWeb();
            break;
          case 'timeline':
            this.openTimeline();
            break;
          case 'trails':
            this.callbacks.onToggleTrails();
            this.applyTrailsToMenu();
            break;
          case 'weather':
            this.openWeatherMenu();
            break;
          case 'disaster':
            this.openDisasterMenu();
            break;
          case 'reset':
            this.openResetConfirm();
            break;
          default:
            break;
        }
      });
    });
  }

  private applySaveStateToMenu(): void {
    const label = this.el.modal.querySelector<HTMLElement>('[data-save-detail]');
    if (label) label.textContent = saveStateText(this.saveState, this.sim.lastAutosavedAt, this.saveDetail);
    const dot = this.el.modal.querySelector<HTMLElement>('[data-autosave-dot]');
    if (dot) dot.classList.toggle('error', this.saveState === 'error');
    const title = this.el.modal.querySelector<HTMLElement>('[data-autosave-title]');
    if (title) title.textContent = this.saveState === 'error' ? 'Autosave paused' : 'Autosave is on';
    const text = this.el.modal.querySelector<HTMLElement>('[data-autosave-text]');
    if (text) {
      text.textContent =
        this.saveState === 'error'
          ? this.saveDetail || 'Local storage is unavailable.'
          : 'The island is saved locally every 10 seconds and when you close the page.';
    }
  }

  private applyTrailsToMenu(): void {
    const row = this.el.modal.querySelector<HTMLElement>('[data-menu-action="trails"]');
    if (row) {
      row.classList.toggle('is-on', this.trailsEnabled);
      row.setAttribute('aria-pressed', String(this.trailsEnabled));
    }
    const state = this.el.modal.querySelector<HTMLElement>('[data-trails-state]');
    if (state) {
      state.textContent = this.trailsEnabled
        ? 'On · dotted paths behind every animal'
        : 'Off · show where animals have been';
    }
    this.el.modal.querySelector<HTMLElement>('.menu-switch')?.classList.toggle('on', this.trailsEnabled);
  }

  // ── Rendering ──────────────────────────────────────────────────────

  private renderPanel(): void {
    const snapshot = this.sim.getSnapshot();
    this.latestSnapshot = snapshot;
    const calendar = snapshot.calendar;
    this.setText(this.el.dateLabel, `${calendar.seasonName} · ${calendar.monthName} ${calendar.dayOfMonth}`);
    this.setText(this.el.yearLabel, `Year ${calendar.year}`);
    this.setText(this.el.clockLabel, calendar.timeLabel);
    const hour = calendar.hour + calendar.minute / 60;
    this.setText(
      this.el.daynightLabel,
      calendar.isNight ? 'Night' : hour < 8 ? 'Dawn' : hour > 17.5 ? 'Dusk' : 'Daylight',
    );
    this.el.sunOrb.style.left = `${Math.max(2, Math.min(96, ((hour - 5.8) / 14) * 100))}%`;
    this.el.sunOrb.classList.toggle('night', calendar.isNight);
    this.setText(this.el.panelWeatherBadge, WEATHER[snapshot.weather].label);
    this.setText(this.el.environmentSeason, `${calendar.seasonName} · ${calendar.monthName}`);
    this.setText(
      this.el.populationTotal,
      `${snapshot.totalPlants} plants · ${snapshot.totalAnimals} animals`,
    );
    const playIcon: IconName = snapshot.paused ? 'play' : 'pause';
    if (playIcon !== this.lastPlayIcon) {
      this.lastPlayIcon = playIcon;
      this.el.playIcon.innerHTML = icon(playIcon);
    }
    this.el.playBtn.setAttribute('aria-label', snapshot.paused ? 'Resume simulation' : 'Pause simulation');
    this.el.playBtn.title = snapshot.paused ? 'Resume' : 'Pause';
    this.el.playBtn.classList.toggle('paused', snapshot.paused);
    this.el.speedSegment.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((button) => {
      button.classList.toggle('active', Number(button.dataset.speed) === snapshot.speed);
    });
    this.setText(this.el.speedCycleLabel, `${snapshot.speed}×`);
    this.el.speedCycle.setAttribute(
      'aria-label',
      snapshot.paused ? `Simulation paused at ${snapshot.speed}× speed` : `Simulation speed ${snapshot.speed}×`,
    );

    this.updatePopulation(snapshot);
    this.updateEnvironment(snapshot);
    this.updateVitals(snapshot);
    this.updateEvents(snapshot);
    this.updateWeatherControls(snapshot.weather);
    this.updateDisasterBanner(snapshot);

    const visibleHistory = snapshot.history.slice(-160);
    const first = visibleHistory[0];
    const last = visibleHistory[visibleHistory.length - 1];
    this.setText(this.el.chartRange, first && last ? `Day ${first.day}–${last.day}` : 'Day 1');
  }

  private updatePopulation(snapshot: SimSnapshot): void {
    const history = snapshot.history;
    const previous = history[Math.max(0, history.length - 5)];
    for (const id of SPECIES_ORDER) {
      const refs = this.popRefs.get(id);
      if (!refs) continue;
      const count = snapshot.counts[id];
      const config = SPECIES_CONFIG[id];
      this.setText(refs.count, String(count));
      const before = previous ? previous[id] : count;
      const delta = count - before;
      refs.trend.className = `pop-trend ${delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'}`;
      this.setText(refs.trend, delta === 0 ? '—' : `${delta > 0 ? '+' : ''}${delta}`);
      const width = `${Math.max(2, Math.min(100, (count / Math.max(1, config.maxPopulation)) * 100))}%`;
      if (refs.bar.style.width !== width) refs.bar.style.width = width;
    }
  }

  private updateEnvironment(snapshot: SimSnapshot): void {
    const env = snapshot.environment;
    const values: Record<string, string> = {
      moisture: `${Math.round(env.moisture * 100)}%`,
      fertility: `${Math.round(env.fertility * 100)}%`,
      sunlight: `${Math.round(env.sunlight * 100)}%`,
      temperature: `${Math.round(env.temperature)}°C`,
      health: `${Math.round(env.health * 100)}%`,
      daylight: `${Math.round(env.daylight * 100)}%`,
    };
    const widths: Record<string, number> = {
      moisture: env.moisture,
      fertility: env.fertility,
      sunlight: env.sunlight,
      temperature: env.temperature / 40,
      health: env.health,
      daylight: env.daylight,
    };
    for (const [key, refs] of this.envRefs) {
      const value = values[key];
      if (value !== undefined) this.setText(refs.value, value);
      const ratio = Math.max(0.02, Math.min(1, widths[key] ?? 0));
      const width = `${Math.round(ratio * 100)}%`;
      if (refs.bar.style.width !== width) refs.bar.style.width = width;
    }

    const degrees = Math.round((snapshot.wind.angle * 180) / Math.PI);
    if (degrees !== this.windDegrees) {
      this.windDegrees = degrees;
      this.el.windArrow.style.transform = `rotate(${degrees}deg)`;
    }
    this.setText(this.el.windLabel, `${windCompass(snapshot.wind.angle)} · ${Math.round(snapshot.wind.strength * 100)}%`);
    this.setText(this.el.windNote, windNote(snapshot.wind.strength));
    this.el.envWind.classList.toggle('is-strong', snapshot.wind.strength > 0.7);
  }

  private updateVitals(snapshot: SimSnapshot): void {
    const totals = snapshot.totals;
    this.setText(this.vitalRefs.get('births') ?? null, String(totals.births));
    this.setText(this.vitalRefs.get('deaths') ?? null, String(totals.deaths));
    this.setText(this.vitalRefs.get('predation') ?? null, String(totals.predation));
    const note = this.vitalGridNote;
    if (note) {
      const deaths = totals.deathsBy;
      const parts = DEATH_CAUSES.filter(([key]) => deaths[key] > 0).map(([key, label]) => `${label} ${deaths[key]}`);
      note.textContent =
        parts.length > 0
          ? `Death causes · ${parts.join(' · ')} · plants ${totals.plantBirths} grown / ${totals.plantDeaths} lost`
          : `No deaths recorded yet · plants ${totals.plantBirths} grown / ${totals.plantDeaths} lost`;
    }
  }

  private updateEvents(snapshot: SimSnapshot): void {
    const signature = `${snapshot.events.length}:${snapshot.events[snapshot.events.length - 1]?.id ?? 0}`;
    if (signature === this.lastEventSignature) return;
    this.lastEventSignature = signature;
    this.el.eventList.replaceChildren();
    const recent = snapshot.events.slice(-7).reverse();
    if (recent.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'event-empty';
      empty.textContent = 'The first field notes will appear as life unfolds.';
      this.el.eventList.append(empty);
      return;
    }
    for (const event of recent) {
      const item = document.createElement('div');
      item.className = `event-item event-${event.kind}`;
      const iconName: IconName = eventIconFor(event.kind);
      const iconWrap = document.createElement('span');
      iconWrap.className = 'event-icon';
      iconWrap.innerHTML = icon(iconName);
      const copy = document.createElement('div');
      const message = document.createElement('p');
      message.textContent = event.message;
      const meta = document.createElement('small');
      const hourFloat = (event.time % 1) * 24;
      const h = Math.floor(hourFloat) % 24;
      const minute = Math.floor((hourFloat - Math.floor(hourFloat)) * 60);
      meta.textContent = `Day ${event.day} · ${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')} · ${event.kind}`;
      copy.append(message, meta);
      item.append(iconWrap, copy);
      this.el.eventList.append(item);
    }
  }

  private updateDisasterBanner(snapshot: SimSnapshot): void {
    const disaster = snapshot.disaster;
    if (!disaster) {
      if (!this.el.activeDisaster.hidden) this.el.activeDisaster.hidden = true;
      if (!this.el.statsNotif.hidden) this.el.statsNotif.hidden = true;
      this.statsNotification = false;
      return;
    }
    const info = DISASTER_INFO[disaster.type];
    this.el.activeDisaster.hidden = false;
    const className = `active-disaster disaster-banner-${disaster.type}`;
    if (this.el.activeDisaster.className !== className) this.el.activeDisaster.className = className;
    if (this.disasterIconFor !== disaster.type) {
      this.disasterIconFor = disaster.type;
      this.el.activeDisasterIcon.innerHTML = icon(info.icon);
    }
    this.setText(this.el.activeDisasterName, info.name);
    const remaining = Math.max(0, disaster.remaining);
    let status: string;
    switch (disaster.type) {
      case 'fire':
        status = `${disaster.fireCells.length} burning ${disaster.fireCells.length === 1 ? 'patch' : 'patches'} · spreading with the wind`;
        break;
      case 'disease': {
        const infected = this.sim.animals.filter((animal) => animal.sick).length;
        status = `${infected} infected · spreading by contact`;
        break;
      }
      case 'drought':
        status = `Soil moisture falling · ${remaining.toFixed(1)} days left`;
        break;
      case 'flood':
        status = `Lowlands submerged · ${remaining.toFixed(1)} days left`;
        break;
      case 'heat':
        status = `${remaining.toFixed(1)} days left · soil baking dry`;
        break;
      case 'cold':
        status = `${remaining.toFixed(1)} days left · herds seeking shelter`;
        break;
      case 'landslide':
        status = `Slope giving way · ${remaining.toFixed(1)} days left`;
        break;
      case 'earthquake':
        status = `Tremors shaking the island · ${remaining.toFixed(1)} days left`;
        break;
      default:
        status = `${remaining.toFixed(1)} days left`;
        break;
    }
    this.setText(this.el.activeDisasterStatus, status);
    if (!this.statsOpen && !this.statsNotification) {
      this.statsNotification = true;
      this.el.statsNotif.hidden = false;
    }
  }

  private updateWeatherControls(weather: Weather): void {
    this.setText(this.el.weatherChipLabel, WEATHER[weather].short);
    if (this.weatherIconFor !== weather) {
      this.weatherIconFor = weather;
      this.el.weatherChipIcon.innerHTML = icon(weatherIcons[weather]);
    }
    this.el.weatherOptions.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach((button) => {
      button.classList.toggle('active', button.dataset.weather === weather);
    });
  }

  private syncControls(): void {
    this.el.speedButtons.forEach((button) => {
      button.classList.toggle('active', Number(button.dataset.speed) === this.sim.speed);
    });
    this.lastPlayIcon = this.sim.paused ? 'play' : 'pause';
    this.el.playIcon.innerHTML = icon(this.lastPlayIcon);
    this.setText(this.el.speedCycleLabel, `${this.sim.speed}×`);
    this.updateWeatherControls(this.sim.weather);
  }

  // ── Builders ───────────────────────────────────────────────────────

  private buildTools(): void {
    for (const group of SPECIES_GROUPS) {
      const block = document.createElement('div');
      block.className = 'tool-group-block';
      block.dataset.group = group.id;
      const label = document.createElement('span');
      label.className = 'tool-group-label';
      label.textContent = group.label;
      label.dataset.short = group.label.replace('Herbivores', 'Herb').replace('Predators', 'Pred');
      const row = document.createElement('div');
      row.className = 'tool-group';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', group.label);
      for (const id of group.species) {
        const config = SPECIES_CONFIG[id];
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tool-btn';
        button.dataset.tool = id;
        button.dataset.group = group.id;
        button.title = `${config.label} — ${config.description} (${TOOL_KEYS[id]})`;
        button.setAttribute('aria-label', `${config.label}. ${config.description}. Shortcut ${TOOL_KEYS[id]}`);
        button.setAttribute('aria-pressed', 'false');
        button.style.setProperty('--tool-color', config.accent);
        button.style.setProperty('--tool-ink', config.darkColor);
        button.innerHTML = `
          <span class="tool-icon">${icon(speciesIcons[id])}</span>
          <span class="tool-label">${config.label}</span>
          <span class="tool-key">${TOOL_KEYS[id]}</span>
        `;
        button.addEventListener('click', () => this.selectTool(id));
        row.append(button);
      }
      block.append(label, row);
      this.el.lifeTools.append(block);
    }

    for (const utility of UTILITY_TOOLS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tool-btn utility';
      button.dataset.tool = utility.id;
      button.title = `${utility.label} — ${utility.hint} (${TOOL_KEYS[utility.id]})`;
      button.setAttribute('aria-label', `${utility.label}. ${utility.hint}. Shortcut ${TOOL_KEYS[utility.id]}`);
      button.setAttribute('aria-pressed', 'false');
      button.innerHTML = `
        <span class="tool-icon">${icon(utility.icon)}</span>
        <span class="tool-label">${utility.label}</span>
        <span class="tool-key">${TOOL_KEYS[utility.id]}</span>
      `;
      button.addEventListener('click', () => this.selectTool(utility.id));
      this.el.utilityTools.append(button);
    }
  }

  private buildWeatherOptions(): void {
    for (const weather of Object.keys(WEATHER) as Weather[]) {
      const info = WEATHER[weather];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `weather-option weather-${weather}`;
      button.dataset.weather = weather;
      button.title = `${info.label} — ${info.description}`;
      button.setAttribute('aria-label', `${info.label}. ${info.description}`);
      button.innerHTML = `<span class="weather-option-icon">${icon(weatherIcons[weather])}</span><span>${info.short}</span>`;
      button.addEventListener('click', () => this.callbacks.onWeatherChange(weather));
      this.el.weatherOptions.append(button);
    }
  }

  private buildPopulationList(): void {
    for (const id of SPECIES_ORDER) {
      const config = SPECIES_CONFIG[id];
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'pop-item';
      row.dataset.species = id;
      row.title = `${config.label} · ${SPECIES_ROLE[id]} — ${config.description} · select the ${config.label.toLowerCase()} tool`;
      row.setAttribute(
        'aria-label',
        `${config.label}. ${SPECIES_ROLE[id]}. Select the ${config.label.toLowerCase()} tool.`,
      );

      const swatch = document.createElement('span');
      swatch.className = 'pop-swatch';
      swatch.style.setProperty('--swatch-color', config.color);
      swatch.style.setProperty('--swatch-accent', config.darkColor);
      swatch.innerHTML = icon(speciesIcons[id]);

      const name = document.createElement('span');
      name.className = 'pop-name';
      name.textContent = config.label;

      const meta = document.createElement('span');
      meta.className = 'pop-meta';
      const count = document.createElement('strong');
      count.textContent = '0';
      const trend = document.createElement('span');
      trend.className = 'pop-trend flat';
      trend.textContent = '—';
      meta.append(count, trend);

      const track = document.createElement('span');
      track.className = 'pop-track';
      const bar = document.createElement('i');
      track.append(bar);

      row.append(swatch, name, meta, track);
      row.addEventListener('click', () => this.selectTool(id));
      this.el.popList.append(row);
      this.popRefs.set(id, { count, trend, bar });
    }
  }

  private buildChartTabs(): void {
    this.el.chartTabs.className = 'chart-tabs';
    this.el.chartTabs.setAttribute('role', 'group');
    this.el.chartTabs.setAttribute('aria-label', 'Chart series group');
    for (const tab of CHART_TABS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `chart-tab${tab.id === 'animals' ? ' active' : ''}`;
      button.dataset.chartMode = tab.id;
      button.title = tab.hint;
      button.textContent = tab.label;
      button.setAttribute('aria-pressed', String(tab.id === 'animals'));
      button.addEventListener('click', () => this.setChartMode(tab.id));
      this.el.chartTabs.append(button);
    }
  }

  private setChartMode(mode: ChartMode): void {
    this.chart.setMode(mode);
    this.el.chartTabs.querySelectorAll<HTMLButtonElement>('.chart-tab').forEach((tab) => {
      const active = tab.dataset.chartMode === mode;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-pressed', String(active));
    });
    this.refreshLegend();
  }

  private refreshLegend(): void {
    const series = this.chart.getSeries();
    const mode = this.chart.getMode();
    const groups: SeriesGroup[] = mode === 'both' ? ['animals', 'plants'] : mode === 'plants' ? ['plants'] : ['animals'];
    this.el.chartLegend.replaceChildren();
    for (const group of groups) {
      if (mode === 'both') {
        const label = document.createElement('span');
        label.className = 'legend-group';
        label.textContent = group === 'animals' ? 'Animals · left axis' : 'Plants · right axis';
        this.el.chartLegend.append(label);
      }
      for (const item of series.filter((entry) => entry.group === group)) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `legend-chip${item.visible ? '' : ' off'}`;
        chip.dataset.series = item.id;
        chip.title = `${item.visible ? 'Hide' : 'Show'} ${item.label}`;
        chip.setAttribute('aria-pressed', String(item.visible));
        chip.setAttribute('aria-label', `${item.label} series, ${item.visible ? 'shown' : 'hidden'}`);
        const dot = document.createElement('i');
        dot.style.background = item.color;
        chip.append(dot, document.createTextNode(item.label));
        chip.addEventListener('click', () => this.chart.toggleSeries(item.id));
        this.el.chartLegend.append(chip);
      }
    }
  }

  private buildEnvironmentGrid(): void {
    const items: Array<{ key: string; label: string; icon: IconName; tone: string }> = [
      { key: 'moisture', label: 'Soil water', icon: 'rain', tone: 'aqua' },
      { key: 'fertility', label: 'Fertility', icon: 'grass', tone: 'leaf' },
      { key: 'sunlight', label: 'Sunlight', icon: 'sun', tone: 'gold' },
      { key: 'temperature', label: 'Warmth', icon: 'clock', tone: 'coral' },
      { key: 'health', label: 'Ecosystem health', icon: 'heart', tone: 'leaf' },
      { key: 'daylight', label: 'Daylight', icon: 'sun', tone: 'gold' },
    ];
    for (const item of items) {
      const card = document.createElement('div');
      card.className = `env-card env-${item.tone}`;
      card.innerHTML = `
        <span class="env-icon">${icon(item.icon)}</span>
        <div class="env-copy">
          <small>${item.label}</small>
          <strong>—</strong>
          <span class="env-track"><i></i></span>
        </div>`;
      this.el.envGrid.append(card);
      this.envRefs.set(item.key, {
        value: card.querySelector('strong') as HTMLElement,
        bar: card.querySelector('.env-track i') as HTMLElement,
      });
    }
  }

  private buildBiomeLegend(): void {
    for (const id of BIOME_ORDER) {
      const biome = BIOMES[id];
      const item = document.createElement('span');
      item.className = 'biome-chip';
      item.title = `${biome.label} — ${biome.description}`;
      const dot = document.createElement('i');
      dot.style.background = biome.color;
      dot.style.borderColor = biome.darkColor;
      const label = document.createElement('span');
      label.textContent = biome.label;
      item.append(dot, label);
      this.el.biomeLegend.append(item);
    }
  }

  private buildVitalGrid(): void {
    const items: Array<{ key: string; label: string; icon: IconName; tone: string }> = [
      { key: 'births', label: 'Births', icon: 'birth', tone: 'leaf' },
      { key: 'deaths', label: 'Deaths', icon: 'death', tone: 'stone' },
      { key: 'predation', label: 'Predation', icon: 'hunt', tone: 'coral' },
    ];
    for (const item of items) {
      const card = document.createElement('div');
      card.className = `vital-card vital-${item.tone}`;
      card.innerHTML = `<span class="vital-icon">${icon(item.icon)}</span><strong>0</strong><small>${item.label}</small>`;
      this.el.vitalGrid.append(card);
      this.vitalRefs.set(item.key, card.querySelector('strong') as HTMLElement);
    }
    const note = document.createElement('p');
    note.className = 'vital-note';
    note.textContent = 'No deaths recorded yet.';
    this.el.vitalGrid.parentElement?.append(note);
    this.vitalGridNote = note;
  }

  private vitalGridNote: HTMLElement | null = null;

  // ── Events & shortcuts ─────────────────────────────────────────────

  private bindEvents(): void {
    this.el.playBtn.addEventListener('click', () => this.callbacks.onTogglePause());
    this.el.speedButtons.forEach((button) => {
      button.addEventListener('click', () => this.callbacks.onSpeedChange(Number(button.dataset.speed)));
    });
    this.el.speedCycle.addEventListener('click', () => {
      if (this.sim.paused) {
        this.callbacks.onTogglePause();
        this.showToast('Simulation resumed.', 'success');
        return;
      }
      const speeds = [1, 2, 4, 8];
      const next = speeds[(speeds.indexOf(this.sim.speed) + 1) % speeds.length] ?? 1;
      this.callbacks.onSpeedChange(next);
    });
    this.el.weatherChip.addEventListener('click', () => this.openWeatherMenu());
    this.el.statsToggle.addEventListener('click', () => this.setStatsOpen(!this.statsOpen));
    this.el.statsClose.addEventListener('click', () => this.setStatsOpen(false));
    this.el.sheetBackdrop.addEventListener('click', () => this.setStatsOpen(false));
    this.el.disasterBtn.addEventListener('click', () => this.openDisasterMenu());
    this.el.menuBtn.addEventListener('click', () => this.openMenu());
    this.el.hintClose.addEventListener('click', () => this.dismissHint());
    this.el.zoomIn.addEventListener('click', () => this.camera.zoomBy(1.22));
    this.el.zoomOut.addEventListener('click', () => this.camera.zoomBy(1 / 1.22));
    this.el.cameraFit.addEventListener('click', () => this.callbacks.onFitIsland());
    this.el.panelTrails.addEventListener('click', () => this.callbacks.onToggleTrails());
    this.el.panelFoodweb.addEventListener('click', () => this.openFoodWeb());
    this.el.panelTimeline.addEventListener('click', () => this.openTimeline());
    this.el.eventsAll.addEventListener('click', () => this.openTimeline());
    this.el.cullSlider.addEventListener('input', () => {
      this.callbacks.onCullRadius(Number(this.el.cullSlider.value));
    });
    this.el.cullMinus.addEventListener('click', () => {
      this.callbacks.onCullRadius(clamp(this.cullRadius - CULL_STEP, CULL_MIN, CULL_MAX));
    });
    this.el.cullPlus.addEventListener('click', () => {
      this.callbacks.onCullRadius(clamp(this.cullRadius + CULL_STEP, CULL_MIN, CULL_MAX));
    });
    this.el.modalBackdrop.addEventListener('pointerdown', (event) => {
      if (event.target === this.el.modalBackdrop) this.closeModal();
    });
    this.el.modal.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-modal-close]')) this.closeModal();
    });
    document.addEventListener('keydown', (event) => {
      if (!this.el.modalBackdrop.hidden) {
        if (event.key === 'Escape') {
          this.closeModal();
          event.preventDefault();
          return;
        }
        if (event.key === 'Tab') {
          const focusable = Array.from(
            this.el.modal.querySelectorAll<HTMLElement>(
              'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((element) => element.getClientRects().length > 0);
          if (focusable.length === 0) return;
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (!first || !last) return;
          if (!this.el.modal.contains(document.activeElement)) {
            first.focus();
            event.preventDefault();
            return;
          }
          if (event.shiftKey && document.activeElement === first) {
            last.focus();
            event.preventDefault();
          } else if (!event.shiftKey && document.activeElement === last) {
            first.focus();
            event.preventDefault();
          }
        }
        return;
      }
      if (event.key === 'Escape' && this.statsOpen && window.innerWidth <= 980) {
        this.setStatsOpen(false);
      }
    });
    window.addEventListener('resize', () => {
      this.updateBackdrop();
      this.el.sheetBackdrop.hidden = !(this.statsOpen && window.innerWidth <= 980);
      this.lastChartSignature = '';
      this.lastChartUpdate = 0;
      this.lastMinimapSignature = '';
      this.drawMinimap(true);
    });
    this.el.minimap.addEventListener('pointerdown', (event) => {
      const rect = this.el.minimap.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const projection = this.minimapProjection();
      const wx = (x - projection.offsetX) / projection.scale;
      const wy = (y - projection.offsetY) / projection.scale;
      this.camera.setCenter(
        clamp(wx, this.camera.bounds.minX, this.camera.bounds.maxX),
        clamp(wy, this.camera.bounds.minY, this.camera.bounds.maxY),
      );
    });
  }

  private selectTool(tool: ToolId): void {
    this.setActiveTool(tool);
    this.dismissHint();
    this.callbacks.onToolChange(tool);
  }

  private revealActiveTool(tool: ToolId): void {
    const strip = this.el.toolScroll;
    const overflowX = strip.scrollWidth > strip.clientWidth + 4;
    const overflowY = strip.scrollHeight > strip.clientHeight + 4;
    if (!overflowX && !overflowY) return;
    const button = document.querySelector<HTMLElement>(`button[data-tool="${tool}"]`);
    if (!button || !this.el.toolScroll.contains(button)) return;
    const area = strip.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    if (overflowY) {
      if (box.top < area.top) strip.scrollTop += box.top - area.top - 8;
      else if (box.bottom > area.bottom) strip.scrollTop += box.bottom - area.bottom + 8;
    }
    if (overflowX) {
      if (box.left < area.left) strip.scrollLeft += box.left - area.left - 8;
      else if (box.right > area.right) strip.scrollLeft += box.right - area.right + 8;
    }
  }

  private updateBackdrop(): void {
    const show = this.statsOpen && window.innerWidth <= 980;
    this.el.sheetBackdrop.hidden = !show;
  }

  private initialiseHint(): void {
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(HINT_KEY) === '1';
    } catch {
      dismissed = false;
    }
    this.el.hintCard.classList.toggle('hidden', dismissed);
  }

  // ── Minimap ────────────────────────────────────────────────────────

  private drawMinimap(force = false): void {
    const sim = this.sim;
    const signature = `${sim.plants.length}:${sim.animals.length}:${this.camera.x.toFixed(1)}:${this.camera.y.toFixed(1)}:${this.camera.zoom.toFixed(3)}:${sim.disaster?.type ?? 'none'}:${sim.disaster?.fireCells.length ?? 0}:${this.el.minimap.clientWidth}x${this.el.minimap.clientHeight}`;
    if (!force && signature === this.lastMinimapSignature) return;
    this.lastMinimapSignature = signature;

    const canvas = this.el.minimap;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const cssWidth = Math.max(100, Math.round(rect.width));
    const cssHeight = Math.max(70, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
      canvas.width = Math.round(cssWidth * dpr);
      canvas.height = Math.round(cssHeight * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    const ocean = ctx.createLinearGradient(0, 0, cssWidth, cssHeight);
    ocean.addColorStop(0, 'rgba(88, 195, 185, 0.42)');
    ocean.addColorStop(1, 'rgba(36, 118, 126, 0.5)');
    ctx.fillStyle = ocean;
    ctx.beginPath();
    roundRect(ctx, 0, 0, cssWidth, cssHeight, 12);
    ctx.fill();

    const projection = this.minimapProjection();
    const project = (x: number, y: number): [number, number] => [
      projection.offsetX + x * projection.scale,
      projection.offsetY + y * projection.scale,
    ];
    const island = coastlinePoints(0, 90);
    ctx.beginPath();
    island.forEach((point, index) => {
      const [x, y] = project(point.x, point.y);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = '#e3cc92';
    ctx.fill();
    const grass = coastlinePoints(0.045, 90);
    ctx.beginPath();
    grass.forEach((point, index) => {
      const [x, y] = project(point.x, point.y);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = '#75b95c';
    ctx.fill();

    for (let bodyIndex = 0; bodyIndex < WATER_BODIES.length; bodyIndex += 1) {
      const points = waterBodyPoints(bodyIndex, 0, 36);
      ctx.beginPath();
      points.forEach((point, index) => {
        const [x, y] = project(point.x, point.y);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fillStyle = '#54c1c2';
      ctx.fill();
    }

    // Sampled flora, coloured by species.
    for (let i = 0; i < sim.plants.length; i += 3) {
      const plant = sim.plants[i];
      if (!plant) continue;
      const [x, y] = project(plant.x, plant.y);
      ctx.fillStyle = SPECIES_CONFIG[plant.species].darkColor;
      ctx.globalAlpha = plant.species === 'grass' ? 0.45 : 0.75;
      ctx.fillRect(x, y, plant.species === 'tree' ? 1.8 : 1.2, plant.species === 'tree' ? 1.8 : 1.2);
    }
    ctx.globalAlpha = 1;

    // Animals, coloured and sized by species.
    for (const animal of sim.animals) {
      const [x, y] = project(animal.x, animal.y);
      const cfg = ANIMAL_CONFIG[animal.species];
      const size = cfg.sizeClass === 'huge' ? 3 : cfg.sizeClass === 'large' ? 2.5 : cfg.sizeClass === 'medium' ? 2 : 1.5;
      ctx.fillStyle = cfg.darkColor;
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 252, 235, 0.75)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }

    if (sim.disaster?.type === 'fire') {
      for (const cell of sim.disaster.fireCells) {
        const [x, y] = project(cell.ix * sim.world.cellSize, cell.iy * sim.world.cellSize);
        ctx.fillStyle = 'rgba(255, 116, 48, 0.9)';
        ctx.beginPath();
        ctx.arc(x, y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const view = this.camera.viewBounds(0);
    const [vx1, vy1] = project(Math.max(0, view.minX), Math.max(0, view.minY));
    const [vx2, vy2] = project(Math.min(sim.world.width, view.maxX), Math.min(sim.world.height, view.maxY));
    ctx.strokeStyle = 'rgba(255, 251, 231, 0.86)';
    ctx.lineWidth = 1.3;
    ctx.strokeRect(vx1, vy1, Math.max(4, vx2 - vx1), Math.max(3, vy2 - vy1));

    const gloss = ctx.createLinearGradient(0, 0, 0, cssHeight);
    gloss.addColorStop(0, 'rgba(255, 255, 255, 0.12)');
    gloss.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gloss;
    ctx.beginPath();
    roundRect(ctx, 0, 0, cssWidth, cssHeight, 12);
    ctx.fill();
  }

  private minimapProjection(): { scale: number; offsetX: number; offsetY: number } {
    const canvas = this.el.minimap;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;
    const scale = Math.min((width - 12) / 2000, (height - 8) / 1400);
    return {
      scale,
      offsetX: (width - 2000 * scale) / 2,
      offsetY: (height - 1400 * scale) / 2,
    };
  }

  // ── Modal plumbing ─────────────────────────────────────────────────

  private openModal(html: string, wide = false): void {
    this.disposeModalViews();
    this.modalReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.el.modal.className = `modal glass-panel${wide ? ' wide' : ''}`;
    this.el.modal.innerHTML = html;
    this.el.modalBackdrop.hidden = false;
    document.body.classList.add('modal-open');
    setIconElements(this.el.modal);
    const focusTarget =
      this.el.modal.querySelector<HTMLButtonElement>('[data-autofocus]') ??
      this.el.modal.querySelector<HTMLButtonElement>('[data-modal-close]') ??
      this.el.modal.querySelector<HTMLButtonElement>('.btn-primary');
    window.setTimeout(() => focusTarget?.focus({ preventScroll: true }), 40);
  }

  private closeModal(): void {
    if (this.el.modalBackdrop.hidden) return;
    this.disposeModalViews();
    this.el.modalBackdrop.hidden = true;
    this.el.modal.innerHTML = '';
    document.body.classList.remove('modal-open');
    this.modalReturnFocus?.focus({ preventScroll: true });
    this.modalReturnFocus = null;
  }

  private disposeModalViews(): void {
    this.foodWebView = null;
    this.timelineView?.destroy();
    this.timelineView = null;
    this.saveView?.destroy();
    this.saveView = null;
  }

  private setText(element: HTMLElement | null, value: string): void {
    if (element && element.textContent !== value) element.textContent = value;
  }

  private must<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`EcoChain UI element not found: ${selector}`);
    return element;
  }
}

function eventIconFor(kind: EventKind): IconName {
  switch (kind) {
    case 'birth':
      return 'birth';
    case 'death':
      return 'death';
    case 'hunt':
      return 'hunt';
    case 'disaster':
      return 'flame';
    case 'weather':
      return 'weather';
    case 'ecology':
      return 'ecology';
    case 'milestone':
      return 'milestone';
    default:
      return 'nature';
  }
}

function saveStateText(state: SaveState, savedAt: number | null, detail: string): string {
  if (state === 'saving') return 'Saving the island…';
  if (state === 'error') return detail || 'Autosave unavailable';
  if (!savedAt) return 'Not saved yet';
  const diff = Math.max(0, Date.now() - savedAt);
  if (diff < 15_000) return 'Last saved just now';
  if (diff < 90_000) return `Last saved ${Math.round(diff / 1000)}s ago`;
  const time = new Date(savedAt);
  return `Last saved ${time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

export { saveStateText, DISASTER_INFO };
