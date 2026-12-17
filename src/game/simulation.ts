import {
  ANIMAL_CONFIG,
  ANIMAL_SPECIES,
  BALANCE,
  BIOMES,
  CELL_SIZE,
  MONTHS,
  PLANT_CONFIG,
  PLANT_SPECIES,
  SEASONS,
  SPECIES_ORDER,
  TIME,
  WEATHER,
  WIND,
  isAnimalSpecies,
  isPlantSpecies,
} from './config';
import { buildFoodWeb } from './foodweb';
import type { FoodWeb } from './foodweb';
import { SeededRandom, clamp, distance, distanceSq } from './random';
import { SpatialHash } from './spatial';
import { IslandWorld } from './world';
import type {
  Animal,
  AnimalConfig,
  AnimalSpecies,
  CalendarInfo,
  DeathTally,
  DisasterState,
  DisasterType,
  EnvironmentSnapshot,
  EventKind,
  FireCell,
  GoalKind,
  HistoryPoint,
  MemoryEntry,
  Plant,
  PlantConfig,
  PlantSpecies,
  SavedGame,
  SavedGameV2,
  Season,
  SimEvent,
  SimSnapshot,
  SpeciesId,
  Totals,
  VisualEffect,
  VisualEffectKind,
  Weather,
  WindState,
} from './types';

export interface ActionResult {
  ok: boolean;
  message: string;
  x?: number;
  y?: number;
}

export interface TrailPoint {
  x: number;
  y: number;
  time: number;
}

export interface OrganismInfo {
  kind: 'animal' | 'plant';
  id: number;
  species: SpeciesId;
  label: string;
  sublabel: string;
  x: number;
  y: number;
  energy?: number;
  health: number;
  age: number;
  /** Expansion detail used by the inspector sheet. */
  detail: OrganismDetail;
}

export interface OrganismDetail {
  stateLabel: string;
  activity: string;
  category: string;
  diet: string;
  habitat: string;
  sexlessNote: string;
  injury: number;
  venom: number;
  gestation: number;
  groupSize: number;
  nest: string;
  memory: string[];
  goal: string;
  traits: string[];
  threatLevel: string;
}

type DeathCause = keyof DeathTally;

const FIXED_STEP = 0.1;
const MAX_STEPS_PER_FRAME = 20;
const FIRE_STEP = 0.16;
const ENV_STEP = 1;
const DISEASE_STEP = 0.75;
const EFFECT_LIMIT = 160;
const HISTORY_STEP = 0.2;
const HISTORY_LIMIT = 480;
const EVENT_LIMIT = 140;
const MEMORY_LIMIT = 4;

const DISASTER_TYPES: DisasterType[] = ['fire', 'drought', 'flood', 'disease', 'heat', 'cold', 'landslide', 'earthquake'];
const EVENT_KINDS: EventKind[] = ['birth', 'death', 'hunt', 'disaster', 'weather', 'milestone', 'nature', 'ecology'];
const WEATHERS: Weather[] = ['clear', 'rain', 'fog', 'wind'];

const DEATH_KEYS: Array<keyof DeathTally> = [
  'age',
  'starvation',
  'predation',
  'disease',
  'fire',
  'flood',
  'heat',
  'cold',
  'landslide',
  'earthquake',
  'injury',
  'culled',
  'unknown',
];

function makeTotals(): Totals {
  const birthsBy = {} as Record<AnimalSpecies, number>;
  for (const species of ANIMAL_SPECIES) birthsBy[species] = 0;
  return {
    births: 0,
    deaths: 0,
    predation: 0,
    plantDeaths: 0,
    plantBirths: 0,
    deathsBy: emptyDeathTally(),
    birthsBy,
  };
}

function emptyDeathTally(): DeathTally {
  return {
    age: 0,
    starvation: 0,
    predation: 0,
    disease: 0,
    fire: 0,
    flood: 0,
    heat: 0,
    cold: 0,
    landslide: 0,
    earthquake: 0,
    injury: 0,
    culled: 0,
    unknown: 0,
  };
}

function safeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function safeFinite(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeWind(state: unknown): WindState {
  if (state && typeof state === 'object') {
    const raw = state as Partial<WindState>;
    return {
      angle: safeNumber(raw.angle, 0.6),
      strength: clamp(safeNumber(raw.strength, 0.3), WIND.minStrength, WIND.maxStrength),
    };
  }
  return { angle: 0.6, strength: 0.3 };
}

function historyCounts(): Pick<HistoryPoint, 'grass' | 'bush' | 'tree' | 'mushroom' | 'rabbit' | 'deer' | 'wolf' | 'elephant' | 'tiger' | 'bear' | 'snake' | 'crocodile' | 'seedbird' | 'hawk'> {
  return {
    grass: 0,
    bush: 0,
    tree: 0,
    mushroom: 0,
    rabbit: 0,
    deer: 0,
    wolf: 0,
    elephant: 0,
    tiger: 0,
    bear: 0,
    snake: 0,
    crocodile: 0,
    seedbird: 0,
    hawk: 0,
  };
}

export class Simulation {
  readonly world: IslandWorld;
  readonly seed: number;
  readonly plantGrid: SpatialHash<Plant>;
  readonly animalGrid: SpatialHash<Animal>;

  plants: Plant[] = [];
  animals: Animal[] = [];
  plantById = new Map<number, Plant>();
  animalById = new Map<number, Animal>();
  moisture: Float32Array;
  fertility: Float32Array;
  scorch: Float32Array;
  /** Dead organic matter; fungi consume it and return fertility. */
  litter: Float32Array;
  /** Slowly healing ground scars from landslides / quakes. */
  scar: Float32Array;

  time = 0;
  weather: Weather = 'clear';
  wind: WindState = { angle: 0.6, strength: 0.3 };
  speed = 1;
  paused = false;
  nextId = 1;
  nextEventId = 1;
  nextPackId = 1;
  totals: Totals = makeTotals();
  history: HistoryPoint[] = [];
  events: SimEvent[] = [];
  effects: VisualEffect[] = [];
  disaster: DisasterState | null = null;
  lastAutosavedAt: number | null = null;
  readonly trails = new Map<number, TrailPoint[]>();

  private rng: SeededRandom;
  private accumulator = 0;
  private envAccumulator = 0;
  private fireAccumulator = 0;
  private diseaseAccumulator = 0;
  private scentAccumulator = 0;
  private trailAccumulator = 0;
  private tickCount = 0;
  private nextSampleDay = 0;
  private nextEffectId = 1;
  private deadPlants = new Set<number>();
  private deadAnimals = new Set<number>();
  private queryPlants: Plant[] = [];
  private queryAnimals: Animal[] = [];
  private lastEventAt: Partial<Record<EventKind, number>> = {};
  private envSnapshot: EnvironmentSnapshot;
  private readonly predatorTable = new Map<AnimalSpecies, AnimalSpecies[]>();
  private readonly shadeGrid: Float32Array;
  private readonly scentCols: number;
  private readonly scentRows: number;
  private readonly scentFood: Float32Array;
  private readonly scentPrey: Float32Array;

  constructor(options: { seed?: number; populated?: boolean } = {}) {
    this.seed = options.seed ?? 0x5eedc0de;
    this.world = new IslandWorld();
    this.rng = new SeededRandom(this.seed);
    this.plantGrid = new SpatialHash(this.world.width, this.world.height, 64);
    this.animalGrid = new SpatialHash(this.world.width, this.world.height, 96);
    this.moisture = Float32Array.from(this.world.baseMoisture);
    this.fertility = Float32Array.from(this.world.baseFertility);
    this.scorch = new Float32Array(this.world.cols * this.world.rows);
    this.litter = new Float32Array(this.world.cols * this.world.rows);
    this.scar = new Float32Array(this.world.cols * this.world.rows);
    this.shadeGrid = new Float32Array(this.world.cols * this.world.rows);
    this.scentCols = Math.ceil(this.world.width / BALANCE.scentCell);
    this.scentRows = Math.ceil(this.world.height / BALANCE.scentCell);
    this.scentFood = new Float32Array(this.scentCols * this.scentRows);
    this.scentPrey = new Float32Array(this.scentCols * this.scentRows);
    this.time = (TIME.startHour / 24) * TIME.daySeconds;
    this.envSnapshot = {
      moisture: 0.5,
      fertility: 0.5,
      sunlight: 0,
      temperature: 18,
      health: 0.7,
      daylight: 0,
    };

    for (const predator of ANIMAL_SPECIES) {
      const prey = ANIMAL_CONFIG[predator].canHunt;
      for (const species of prey) {
        const list = this.predatorTable.get(species) ?? [];
        list.push(predator);
        this.predatorTable.set(species, list);
      }
    }

    if (options.populated !== false) {
      this.seedIsland();
    }

    this.rebuildSpatialIndexes();
    this.updateEnvironmentSnapshot();
    this.recordHistory();
    this.nextSampleDay = this.time / TIME.daySeconds + HISTORY_STEP;
    this.addEvent('nature', 'A living island awakens beneath the morning sun.');
  }

  // ── Public controls ────────────────────────────────────────────────

  get dayFloat(): number {
    return this.time / TIME.daySeconds;
  }

  get plantCount(): number {
    return this.plants.length;
  }

  get animalCount(): number {
    return this.animals.length;
  }

  get trailList(): ReadonlyMap<number, TrailPoint[]> {
    return this.trails;
  }

  getCalendar(): CalendarInfo {
    const absoluteDay = Math.floor(this.dayFloat);
    const dayOfYear = ((absoluteDay % TIME.daysPerYear) + TIME.daysPerYear) % TIME.daysPerYear;
    const year = Math.floor(absoluteDay / TIME.daysPerYear) + 1;
    const monthIndex = Math.floor(dayOfYear / TIME.daysPerMonth);
    const dayOfMonth = (dayOfYear % TIME.daysPerMonth) + 1;
    const season = this.seasonForMonth(monthIndex);
    const hourFloat = (this.dayFloat - absoluteDay) * 24;
    const hour = Math.floor(hourFloat);
    const minute = Math.floor((hourFloat - hour) * 60);
    const rawSun = this.rawSunFactor(hourFloat);
    const sunFactor = rawSun * WEATHER[this.weather].sunlight;
    const isNight = rawSun < 0.08;
    const monthName = MONTHS[monthIndex] ?? MONTHS[0];
    return {
      year,
      monthIndex,
      monthName,
      dayOfMonth,
      dayOfYear: absoluteDay,
      dayNumber: absoluteDay + 1,
      season,
      seasonName: SEASONS[season].name,
      hour,
      minute,
      isNight,
      sunFactor,
      timeLabel: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      dateLabel: `${SEASONS[season].name} · ${monthName} ${dayOfMonth}`,
    };
  }

  setSpeed(speed: number): void {
    if (speed === 1 || speed === 2 || speed === 4 || speed === 8) {
      this.speed = speed;
      if (this.paused) this.paused = false;
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.accumulator = 0;
  }

  togglePaused(): void {
    this.paused = !this.paused;
    this.accumulator = 0;
  }

  setWeather(weather: Weather): boolean {
    if (!WEATHERS.includes(weather) || weather === this.weather) return false;
    this.weather = weather;
    const cfg = WEATHER[weather];
    this.addEvent('weather', `${cfg.label} settle over the island.`);
    this.pushEffect('place', this.world.width / 2, 380, 2.3, '#ffffff');
    if (weather === 'rain' && this.disaster?.type === 'fire') {
      this.addEvent('weather', 'Rain hisses through the canopy and slows the wildfire.');
    }
    if (weather === 'rain') {
      this.moisture = this.moisture.map((value) => Math.min(1, value + 0.04)) as Float32Array;
    }
    if (weather === 'wind') {
      this.wind = { angle: this.wind.angle, strength: Math.min(WIND.maxStrength, this.wind.strength + 0.35) };
    }
    return true;
  }

  setWind(angle: number, strength: number): void {
    this.wind = {
      angle: Number.isFinite(angle) ? angle : this.wind.angle,
      strength: clamp(strength, WIND.minStrength, WIND.maxStrength),
    };
  }

  /** Every disaster is player-triggered; nothing in the tick loop starts one. */
  triggerDisaster(type: DisasterType): ActionResult {
    if (this.disaster) {
      const name =
        this.disaster.type === 'disease'
          ? 'outbreak'
          : this.disaster.type === 'heat'
            ? 'heatwave'
            : this.disaster.type === 'cold'
              ? 'cold snap'
              : this.disaster.type === 'landslide'
                ? 'landslide'
                : this.disaster.type === 'earthquake'
                  ? 'earthquake'
                  : this.disaster.type === 'fire'
                    ? 'wildfire'
                    : this.disaster.type;
      return {
        ok: false,
        message: `The ${name} is still reshaping the island. Let it run its course.`,
      };
    }
    switch (type) {
      case 'fire':
        return this.triggerFire();
      case 'drought':
      case 'flood':
      case 'heat':
      case 'cold':
        return this.triggerTimedDisaster(type);
      case 'disease':
        return this.triggerDisease();
      case 'landslide':
        return this.triggerLandslide();
      case 'earthquake':
        return this.triggerEarthquake();
      default:
        return { ok: false, message: 'That force is not available on this island.' };
    }
  }

  markAutosaved(timestamp: number): void {
    this.lastAutosavedAt = timestamp;
  }

  update(realDt: number): void {
    this.updateEffects(realDt);
    if (this.paused) return;
    const scaled = Math.min(realDt, 0.1) * this.speed;
    this.accumulator += scaled;
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME) {
      this.tick(FIXED_STEP);
      this.accumulator -= FIXED_STEP;
      steps += 1;
    }
    if (steps >= MAX_STEPS_PER_FRAME) this.accumulator = 0;
  }

  advanceSimSeconds(seconds: number): void {
    const total = Math.max(0, seconds);
    const steps = Math.round(total / FIXED_STEP);
    for (let i = 0; i < steps; i += 1) this.tick(FIXED_STEP);
    const remainder = total - steps * FIXED_STEP;
    if (remainder > 1e-6) this.tick(remainder);
    this.accumulator = 0;
  }

  // ── Placement and picking ─────────────────────────────────────────

  placeSpecies(species: SpeciesId, x: number, y: number): ActionResult {
    const placed = this.snapPlacement(species, x, y);
    if (!placed) {
      return {
        ok: false,
        message: isPlantSpecies(species)
          ? 'Plants need open, dry island soil away from water and cliffs.'
          : 'That creature needs suitable ground to settle on.',
      };
    }
    if (isPlantSpecies(species)) {
      if (this.plants.length >= BALANCE.maxPlants) {
        return { ok: false, message: 'The island is already thick with plant life.' };
      }
      const cfg = PLANT_CONFIG[species];
      if (this.countPlantSpecies(species) >= cfg.maxPopulation) {
        return { ok: false, message: `${cfg.plural} have reached their natural limit on this island.` };
      }
      const plant = this.createPlant(species, placed.x, placed.y, cfg.initialSize, true);
      this.plantGrid.insert(plant);
      this.pushEffect('place', placed.x, placed.y, 1.2, cfg.accent);
      return { ok: true, message: `${cfg.label} planted.`, x: placed.x, y: placed.y };
    }

    const cfg = ANIMAL_CONFIG[species];
    if (this.animals.length >= BALANCE.maxAnimals) {
      return { ok: false, message: 'The island cannot support another creature right now.' };
    }
    if (this.countSpecies(species) >= cfg.maxPopulation) {
      return { ok: false, message: `${cfg.plural} have reached their natural limit on this island.` };
    }
    const animal = this.createAnimal(species, placed.x, placed.y, cfg.matureAge + 0.5);
    animal.energy = 0.88;
    animal.reproCooldown = 0.3;
    animal.packId = this.newPackId();
    this.animals.push(animal);
    this.animalById.set(animal.id, animal);
    this.animalGrid.insert(animal);
    this.pushEffect('place', placed.x, placed.y, 1.2, cfg.accent);
    return { ok: true, message: `${cfg.label} released onto the island.`, x: placed.x, y: placed.y };
  }

  removeAt(x: number, y: number, radius = 30): ActionResult {
    let bestAnimal: Animal | null = null;
    let bestPlant: Plant | null = null;
    let bestAnimalDist = radius * radius;
    let bestPlantDist = radius * radius;

    for (const animal of this.animals) {
      if (this.deadAnimals.has(animal.id)) continue;
      const d = distanceSq(x, y, animal.x, animal.y);
      if (d <= bestAnimalDist) {
        bestAnimal = animal;
        bestAnimalDist = d;
      }
    }
    for (const plant of this.plants) {
      if (this.deadPlants.has(plant.id)) continue;
      const d = distanceSq(x, y, plant.x, plant.y);
      if (d <= bestPlantDist) {
        bestPlant = plant;
        bestPlantDist = d;
      }
    }

    if (bestAnimal) {
      const cfg = ANIMAL_CONFIG[bestAnimal.species];
      this.deadAnimals.add(bestAnimal.id);
      this.pushEffect('remove', bestAnimal.x, bestAnimal.y, 1.1, cfg.accent);
      this.animalGrid.clear();
      this.rebuildAnimalGrid();
      this.cleanupDead();
      return { ok: true, message: `${cfg.label} removed from the island.`, x: bestAnimal.x, y: bestAnimal.y };
    }
    if (bestPlant) {
      const cfg = PLANT_CONFIG[bestPlant.species];
      this.deadPlants.add(bestPlant.id);
      this.pushEffect('remove', bestPlant.x, bestPlant.y, 1, cfg.accent);
      this.cleanupDead();
      return { ok: true, message: `${cfg.label} cleared away.`, x: bestPlant.x, y: bestPlant.y };
    }
    return { ok: false, message: 'Nothing close enough to remove.' };
  }

  /**
   * Sandbox area removal. Manual only, used by the cull tool: removes every
   * plant and animal whose centre is inside the circle.
   */
  removeArea(x: number, y: number, radius = 120): ActionResult {
    const radiusSq = radius * radius;
    let plants = 0;
    let animals = 0;
    const animalSpecies = new Map<AnimalSpecies, number>();
    for (const plant of this.plants) {
      if (this.deadPlants.has(plant.id)) continue;
      if (distanceSq(x, y, plant.x, plant.y) > radiusSq) continue;
      this.deadPlants.add(plant.id);
      this.addLitter(plant.x, plant.y, plant.size * 0.1);
      plants += 1;
    }
    for (const animal of this.animals) {
      if (this.deadAnimals.has(animal.id)) continue;
      if (distanceSq(x, y, animal.x, animal.y) > radiusSq) continue;
      this.deadAnimals.add(animal.id);
      this.totals.deaths += 1;
      this.totals.deathsBy.culled += 1;
      animals += 1;
      animalSpecies.set(animal.species, (animalSpecies.get(animal.species) ?? 0) + 1);
    }
    this.cleanupDead();
    this.rebuildSpatialIndexes();
    if (plants + animals === 0) {
      return { ok: false, message: 'No organisms were inside that clearing.' };
    }
    this.pushEffect('cull', x, y, 1.8, '#f6d27a');
    const summary = animals > 0 ? `${plants} plants and ${animals} animals removed.` : `${plants} plants removed.`;
    this.addEvent('disaster', `A hand-cleared clearing was opened. ${summary}`);
    return { ok: true, message: summary, x, y };
  }

  pickOrganism(x: number, y: number): OrganismInfo | null {
    let closest: Animal | Plant | null = null;
    let closestDist = 36 * 36;
    let kind: 'animal' | 'plant' = 'plant';

    for (const animal of this.animals) {
      if (this.deadAnimals.has(animal.id)) continue;
      const d = distanceSq(x, y, animal.x, animal.y - 6);
      if (d < closestDist) {
        closest = animal;
        closestDist = d;
        kind = 'animal';
      }
    }
    if (!closest) {
      for (const plant of this.plants) {
        if (this.deadPlants.has(plant.id)) continue;
        const d = distanceSq(x, y, plant.x, plant.y);
        if (d < closestDist) {
          closest = plant;
          closestDist = d;
          kind = 'plant';
        }
      }
    }
    if (!closest) return null;
    if (kind === 'animal') return this.describeAnimal(closest as Animal);
    return this.describePlant(closest as Plant);
  }

  inspectAnimal(id: number): OrganismInfo | null {
    const animal = this.animalById.get(id);
    if (!animal || this.deadAnimals.has(animal.id)) return null;
    return this.describeAnimal(animal);
  }

  private describeAnimal(animal: Animal): OrganismInfo {
    const cfg = ANIMAL_CONFIG[animal.species];
    const adult = animal.age >= cfg.matureAge;
    const status = this.animalStateLabel(animal);
    const group = this.groupSizeOf(animal);
    return {
      kind: 'animal',
      id: animal.id,
      species: animal.species,
      label: cfg.label,
      sublabel: `${adult ? 'Adult' : 'Young'} · ${status} · Energy ${Math.round(animal.energy * 100)}%`,
      x: animal.x,
      y: animal.y,
      energy: animal.energy,
      health: animal.health,
      age: animal.age,
      detail: {
        stateLabel: status,
        activity: `${cfg.activity.charAt(0).toUpperCase() + cfg.activity.slice(1)} · ${this.activityNow(animal, cfg)}`,
        category: cfg.categoryLabel,
        diet: cfg.preferredFood.length + cfg.canHunt.length > 0 ? this.describeDiet(animal) : 'None',
        habitat: cfg.habitats.join(', '),
        sexlessNote: adult ? 'Mature' : `${Math.round((animal.age / cfg.matureAge) * 100)}% grown`,
        injury: animal.injury,
        venom: animal.venom,
        gestation: animal.gestation,
        groupSize: group,
        nest: animal.nestX !== null && animal.nestY !== null ? 'Built' : cfg.buildsNest ? 'None yet' : 'Not a nest builder',
        memory: animal.memory.map((entry) => `${entry.kind} at ${Math.round(entry.x)}, ${Math.round(entry.y)} (${Math.round(entry.strength * 100)}%)`),
        goal: animal.goalKind ? `Traveling to ${animal.goalKind}` : animal.state === 'hunt' ? 'Pursuing prey' : 'None',
        traits: this.animalTraits(animal, cfg),
        threatLevel: cfg.trophicLevel >= 3 ? 'Apex' : cfg.trophicLevel === 2 ? 'Dangerous' : cfg.trophicLevel === 1 ? 'Harmless' : 'Producer',
      },
    };
  }

  private describePlant(plant: Plant): OrganismInfo {
    const cfg = PLANT_CONFIG[plant.species];
    const state =
      cfg.role === 'decomposer'
        ? plant.health > 0.6
          ? 'Fruiting'
          : 'Fading'
        : plant.health > 0.6
          ? 'Thriving'
          : plant.health > 0.3
            ? 'Stressed'
            : 'Fading';
    return {
      kind: 'plant',
      id: plant.id,
      species: plant.species,
      label: cfg.label,
      sublabel: `${Math.round(plant.size * 100)}% grown · ${state}`,
      x: plant.x,
      y: plant.y,
      health: plant.health,
      age: plant.age,
      detail: {
        stateLabel: state,
        activity: cfg.role === 'decomposer' ? 'Decomposing litter' : 'Growing',
        category: cfg.role === 'decomposer' ? 'Decomposer' : 'Producer',
        diet: cfg.role === 'decomposer' ? 'Litter and dead matter' : 'Sunlight, water, soil nutrients',
        habitat: cfg.habitats.join(', '),
        sexlessNote: `${Math.round(plant.size * 100)}% of full size`,
        injury: 0,
        venom: 0,
        gestation: 0,
        groupSize: 0,
        nest: '—',
        memory: [],
        goal: '—',
        traits: [
          cfg.seedType === 'wind' ? 'Wind-dispersed' : cfg.seedType === 'animal' ? 'Animal-dispersed' : 'Spore-dispersed',
          cfg.pioneer ? 'Pioneer species' : 'Climax species',
          `Shade ${Math.round(cfg.shade * 100)}%`,
        ],
        threatLevel: 'Producer',
      },
    };
  }

  private describeDiet(animal: Animal): string {
    const cfg = ANIMAL_CONFIG[animal.species];
    const parts: string[] = [];
    if (cfg.preferredFood.length > 0) {
      parts.push(cfg.preferredFood.map((id) => PLANT_CONFIG[id].label.toLowerCase()).join(', '));
    }
    if (cfg.canHunt.length > 0) {
      parts.push(cfg.canHunt.map((id) => ANIMAL_CONFIG[id].label.toLowerCase()).join(', '));
    }
    return parts.join(' · ');
  }

  private animalTraits(animal: Animal, cfg: AnimalConfig): string[] {
    const traits: string[] = [];
    if (cfg.flight) traits.push('Flies');
    if (cfg.swim) traits.push('Swims');
    if (cfg.ambush) traits.push('Ambusher');
    if (cfg.cooperative) traits.push('Cooperative hunter');
    if (cfg.venomous) traits.push('Venomous');
    if (cfg.buildsNest) traits.push(animal.nestX !== null ? 'Nest built' : 'Nest builder');
    if (cfg.groupSize > 1) traits.push(`Herd/pack of ${cfg.groupSize}`);
    if (animal.injury > 0.15) traits.push(`Wounded ${Math.round(animal.injury * 100)}%`);
    if (animal.venom > 0.15) traits.push(`Venom ${Math.round(animal.venom * 100)}%`);
    if (animal.sick) traits.push('Sick');
    if (animal.gestation > 0) traits.push('Expecting');
    return traits;
  }

  private activityNow(animal: Animal, cfg: AnimalConfig): string {
    const calendar = this.getCalendar();
    const sleepy = this.shouldSleep(animal, cfg, calendar);
    if (sleepy) return 'Sleeping hours';
    if (calendar.isNight) return 'Night';
    return 'Day';
  }

  // ── Snapshots and persistence ─────────────────────────────────────

  getSpeciesCounts(): Record<SpeciesId, number> {
    const counts = {} as Record<SpeciesId, number>;
    for (const species of SPECIES_ORDER) counts[species] = 0;
    for (const plant of this.plants) {
      if (!this.deadPlants.has(plant.id)) counts[plant.species] += 1;
    }
    for (const animal of this.animals) {
      if (!this.deadAnimals.has(animal.id)) counts[animal.species] += 1;
    }
    return counts;
  }

  getSnapshot(): SimSnapshot {
    const counts = this.getSpeciesCounts();
    const adults = {} as Record<AnimalSpecies, number>;
    const juveniles = {} as Record<AnimalSpecies, number>;
    for (const species of ANIMAL_SPECIES) {
      adults[species] = 0;
      juveniles[species] = 0;
    }
    for (const animal of this.animals) {
      if (this.deadAnimals.has(animal.id)) continue;
      if (animal.age >= ANIMAL_CONFIG[animal.species].matureAge) adults[animal.species] += 1;
      else juveniles[animal.species] += 1;
    }
    const totalAnimals = ANIMAL_SPECIES.reduce((sum, species) => sum + counts[species], 0);
    const totalPlants = PLANT_SPECIES.reduce((sum, species) => sum + counts[species], 0);
    return {
      counts,
      adults,
      juveniles,
      totalAnimals,
      totalPlants,
      environment: { ...this.envSnapshot },
      totals: {
        ...this.totals,
        deathsBy: { ...this.totals.deathsBy },
        birthsBy: { ...this.totals.birthsBy },
      },
      history: this.history.map((point) => ({ ...point })),
      events: this.events.map((event) => ({ ...event })),
      weather: this.weather,
      wind: { ...this.wind },
      disaster: this.disaster
        ? {
            ...this.disaster,
            fireCells: this.disaster.fireCells.map((cell) => ({ ...cell })),
          }
        : null,
      calendar: this.getCalendar(),
      speed: this.speed,
      paused: this.paused,
      autosavedAt: this.lastAutosavedAt,
    };
  }

  getFoodWeb(): FoodWeb {
    return buildFoodWeb(this.getSpeciesCounts());
  }

  getEnvironmentSnapshot(): EnvironmentSnapshot {
    return { ...this.envSnapshot };
  }

  getFloodLevel(): number {
    if (this.disaster?.type !== 'flood') return 0;
    const duration = BALANCE.floodDuration;
    const progress = clamp(this.disaster.elapsed / duration, 0, 1);
    if (progress < 0.22) return this.easeInOut(progress / 0.22) * 0.88;
    if (progress > 0.78) return this.easeInOut((1 - progress) / 0.22) * 0.88 + 0.12;
    return 1;
  }

  getFloodElevation(): number {
    return 0.125 + this.getFloodLevel() * 0.23;
  }

  serialize(savedAt = Date.now()): SavedGameV2 {
    const roundArray = (array: Float32Array): number[] =>
      Array.from(array, (value) => Math.round(value * 1000) / 1000);
    return {
      version: 2,
      savedAt,
      seed: this.seed,
      rngState: this.rng.state,
      time: this.time,
      nextId: this.nextId,
      weather: this.weather,
      speed: this.speed,
      paused: this.paused,
      plants: this.plants.map((plant) => ({ ...plant })),
      animals: this.animals.map((animal) => ({
        ...animal,
        memory: animal.memory.map((entry) => ({ ...entry })),
      })),
      history: this.history.map((point) => ({ ...point })),
      events: this.events.map((event) => ({ ...event })),
      totals: {
        ...this.totals,
        deathsBy: { ...this.totals.deathsBy },
        birthsBy: { ...this.totals.birthsBy },
      },
      disaster: this.disaster
        ? { ...this.disaster, fireCells: this.disaster.fireCells.map((cell) => ({ ...cell })) }
        : null,
      moisture: roundArray(this.moisture),
      fertility: roundArray(this.fertility),
      scorch: roundArray(this.scorch),
      litter: roundArray(this.litter),
      scar: roundArray(this.scar),
      windAngle: this.wind.angle,
      windStrength: this.wind.strength,
      nextSampleDay: this.nextSampleDay,
      nextEventId: this.nextEventId,
      nextPackId: this.nextPackId,
    };
  }

  // ── Tick pipeline ──────────────────────────────────────────────────

  private tick(dt: number): void {
    this.time += dt;
    this.tickCount += 1;
    this.updateDisasterClock(dt);
    this.envAccumulator += dt;
    if (this.envAccumulator >= ENV_STEP) {
      const envDt = this.envAccumulator;
      this.envAccumulator = 0;
      this.updateEnvironment(envDt);
    }
    this.rebuildSpatialIndexes();
    this.updatePlants(dt);
    this.updateFire(dt);
    this.updateDisease(dt);
    this.updateAnimals(dt);
    this.scentAccumulator += dt;
    if (this.scentAccumulator >= BALANCE.scentInterval) {
      this.scentAccumulator = 0;
      this.rebuildScent();
    }
    this.recordTrails(dt);
    this.cleanupDead();
    this.sampleHistory();
  }

  private updateEffects(realDt: number): void {
    let changed = false;
    for (const effect of this.effects) {
      effect.life -= realDt;
      if (effect.life <= 0) changed = true;
    }
    if (changed) this.effects = this.effects.filter((effect) => effect.life > 0);
  }

  private pushEffect(kind: VisualEffectKind, x: number, y: number, life = 1.4, color?: string): void {
    this.effects.push({ id: this.nextEffectId++, kind, x, y, life, maxLife: life, color });
    if (this.effects.length > EFFECT_LIMIT) this.effects.splice(0, this.effects.length - EFFECT_LIMIT);
  }

  // ── Environment, wind and scent ──────────────────────────────────

  private rawSunFactor(hourFloat: number): number {
    if (hourFloat <= TIME.dawnHour || hourFloat >= TIME.duskHour) return 0;
    const t = (hourFloat - TIME.dawnHour) / (TIME.duskHour - TIME.dawnHour);
    return Math.pow(Math.sin(t * Math.PI), 0.82);
  }

  private seasonForMonth(monthIndex: number): Season {
    if (monthIndex < 3) return 'spring';
    if (monthIndex < 6) return 'summer';
    if (monthIndex < 9) return 'autumn';
    return 'winter';
  }

  private updateWind(dt: number): void {
    const target =
      this.weather === 'wind' ? 0.9 : this.weather === 'rain' ? 0.46 : this.weather === 'fog' ? 0.16 : 0.3;
    this.wind.strength = clamp(
      this.wind.strength +
        (target - this.wind.strength) * 0.05 * dt +
        (this.rng.next() - 0.5) * 0.02 * dt,
      WIND.minStrength,
      WIND.maxStrength,
    );
    this.wind.angle +=
      (this.rng.next() - 0.5) * WIND.angleChangePerSecond * dt * (0.35 + this.wind.strength);
  }

  private updateEnvironment(dt: number): void {
    const calendar = this.getCalendar();
    const sun = calendar.sunFactor;
    const drought = this.disaster?.type === 'drought';
    const flood = this.disaster?.type === 'flood';
    const heat = this.disaster?.type === 'heat';
    const cold = this.disaster?.type === 'cold';
    const seasonMoisture = calendar.season === 'summer' ? 0.84 : calendar.season === 'winter' ? 0.96 : 1;
    const floodLevel = this.getFloodLevel();
    const floodElevation = this.getFloodElevation();

    this.updateWind(dt);

    // Recompute shading from standing vegetation once per environment tick.
    this.shadeGrid.fill(0);
    for (const plant of this.plants) {
      if (this.deadPlants.has(plant.id)) continue;
      const cfg = PLANT_CONFIG[plant.species];
      if (cfg.shade <= 0) continue;
      const index = this.world.cellIndexAt(plant.x, plant.y);
      const shade = cfg.shade * Math.min(1.3, plant.size);
      if (shade > (this.shadeGrid[index] ?? 0)) this.shadeGrid[index] = shade;
    }

    for (let index = 0; index < this.moisture.length; index += 1) {
      if (this.world.water[index] === 1) {
        this.moisture[index] = 1;
        continue;
      }
      const baseMoisture = this.world.baseMoisture[index] ?? 0.45;
      const baseFertility = this.world.baseFertility[index] ?? 0.5;
      const shade = this.shadeGrid[index] ?? 0;
      let moisture = this.moisture[index] ?? baseMoisture;
      if (flood) {
        moisture += 0.018 * dt;
      } else if (this.weather === 'rain') {
        moisture += 0.0075 * dt * (0.7 + sun * 0.3);
      } else if (this.weather === 'fog') {
        moisture += 0.0008 * dt;
      } else if (this.weather === 'wind') {
        moisture -= 0.0011 * dt * (0.4 + sun) * (1 - shade * 0.6);
      } else {
        const nightCalm = sun < 0.06 ? 0.3 : 1;
        moisture -= 0.00065 * dt * (0.35 + sun) * (1 - shade * 0.7) * nightCalm;
      }
      if (drought) moisture -= 0.0095 * dt;
      if (heat) moisture -= 0.0055 * dt * (1 - shade * 0.5);
      if (cold) moisture -= 0.0012 * dt;
      const target = baseMoisture * seasonMoisture;
      moisture += (target - moisture) * 0.009 * dt;
      this.moisture[index] = clamp(moisture, 0.015, 1);

      let fertility = this.fertility[index] ?? baseFertility;
      fertility += (baseFertility - fertility) * 0.0032 * dt;
      if (this.weather === 'rain') fertility += 0.0007 * dt;
      if (floodLevel > 0.35) {
        const elevation = this.world.elevation[index] ?? 0;
        if (elevation < floodElevation) fertility += 0.0018 * dt;
      }
      const litter = this.litter[index] ?? 0;
      if (litter > 0.002) {
        const decayed = Math.min(litter, 0.0012 * dt * (0.5 + sun * 0.5));
        this.litter[index] = litter - decayed;
        fertility += decayed * 0.22;
      }
      this.fertility[index] = clamp(fertility, 0.08, 1);

      let scorch = this.scorch[index] ?? 0;
      if (scorch > 0) {
        const recovery = this.weather === 'rain' ? 0.0055 : heat ? 0.0004 : 0.0007;
        scorch -= recovery * dt;
        this.scorch[index] = Math.max(0, scorch);
      }
      const scar = this.scar[index] ?? 0;
      if (scar > 0) {
        const healing = this.weather === 'rain' ? 0.0016 : 0.0005;
        this.scar[index] = Math.max(0, scar - healing * dt);
      }
    }

    if (flood) this.applyFloodDamage(dt, floodElevation);
    this.updateEnvironmentSnapshot();
  }

  private applyFloodDamage(dt: number, floodElevation: number): void {
    const dtDays = dt / TIME.daySeconds;
    const level = this.getFloodLevel();
    if (level < 0.12) return;
    const damage = 0.5 * dtDays * level;
    for (const plant of this.plants) {
      if (this.deadPlants.has(plant.id)) continue;
      if (this.world.elevationAt(plant.x, plant.y) >= floodElevation) continue;
      plant.health -= damage * 1.2;
      plant.size = Math.max(0, plant.size - 0.018 * dtDays * level);
      if (plant.health <= 0 || plant.size <= 0.02) this.markPlantDead(plant);
    }
    for (const animal of this.animals) {
      if (this.deadAnimals.has(animal.id)) continue;
      if (this.world.elevationAt(animal.x, animal.y) >= floodElevation) continue;
      if (animal.species === 'crocodile') continue;
      animal.health -= damage * 2.2;
      animal.energy = Math.max(0, animal.energy - 0.09 * dtDays);
      if (animal.health <= 0) this.killAnimal(animal, 'flood');
    }
  }

  private updateEnvironmentSnapshot(): void {
    let moisture = 0;
    let fertility = 0;
    let count = 0;
    for (let index = 0; index < this.moisture.length; index += 1) {
      if (this.world.plantable[index] !== 1) continue;
      moisture += this.moisture[index] ?? 0;
      fertility += this.fertility[index] ?? 0;
      count += 1;
    }
    const calendar = this.getCalendar();
    const season = SEASONS[calendar.season];
    const avgMoisture = count > 0 ? moisture / count : 0;
    const avgFertility = count > 0 ? fertility / count : 0;
    let temp = season.temp + (calendar.sunFactor - 0.25) * 7;
    if (this.weather === 'rain') temp -= 2;
    if (this.weather === 'fog') temp -= 1.3;
    if (this.weather === 'wind') temp -= 0.8;
    if (this.disaster?.type === 'drought') temp += 6;
    if (this.disaster?.type === 'heat') temp += 11;
    if (this.disaster?.type === 'cold') temp -= 19;
    if (this.disaster?.type === 'flood') temp -= 2.8;
    if (this.disaster?.type === 'fire') temp += 2.4;
    this.envSnapshot = {
      moisture: clamp(avgMoisture, 0, 1),
      fertility: clamp(avgFertility, 0, 1),
      sunlight: clamp(calendar.sunFactor, 0, 1),
      temperature: Math.round(temp * 10) / 10,
      health: clamp(avgMoisture * 0.56 + avgFertility * 0.44, 0, 1),
      daylight: clamp(calendar.sunFactor, 0, 1),
    };
  }

  private addLitter(x: number, y: number, amount: number): void {
    const index = this.world.cellIndexAt(x, y);
    this.litter[index] = clamp((this.litter[index] ?? 0) + amount, 0, 1.5);
  }

  private rebuildScent(): void {
    this.scentFood.fill(0);
    this.scentPrey.fill(0);
    for (const plant of this.plants) {
      if (this.deadPlants.has(plant.id)) continue;
      const cfg = PLANT_CONFIG[plant.species];
      const index = this.scentIndexAt(plant.x, plant.y);
      this.scentFood[index] = (this.scentFood[index] ?? 0) + cfg.energyValue * plant.size * plant.health;
    }
    for (const animal of this.animals) {
      if (this.deadAnimals.has(animal.id)) continue;
      const cfg = ANIMAL_CONFIG[animal.species];
      const index = this.scentIndexAt(animal.x, animal.y);
      this.scentPrey[index] = (this.scentPrey[index] ?? 0) + cfg.nutrition;
    }
  }

  private scentIndexAt(x: number, y: number): number {
    const ix = clamp(Math.floor(x / BALANCE.scentCell), 0, this.scentCols - 1);
    const iy = clamp(Math.floor(y / BALANCE.scentCell), 0, this.scentRows - 1);
    return iy * this.scentCols + ix;
  }

  private scanScent(
    animal: Animal,
    cfg: AnimalConfig,
    which: 'food' | 'prey',
  ): { x: number; y: number; amount: number } | null {
    const grid = which === 'food' ? this.scentFood : this.scentPrey;
    const radiusCells = Math.min(9, Math.ceil((cfg.perception * cfg.scentRange) / BALANCE.scentCell));
    const originX = Math.floor(animal.x / BALANCE.scentCell);
    const originY = Math.floor(animal.y / BALANCE.scentCell);
    let best: { x: number; y: number; amount: number } | null = null;
    let bestScore = 0;
    for (let dy = -radiusCells; dy <= radiusCells; dy += 1) {
      const iy = originY + dy;
      if (iy < 0 || iy >= this.scentRows) continue;
      for (let dx = -radiusCells; dx <= radiusCells; dx += 1) {
        const ix = originX + dx;
        if (ix < 0 || ix >= this.scentCols) continue;
        const amount = grid[iy * this.scentCols + ix] ?? 0;
        if (amount <= 0.01) continue;
        const x = ix * BALANCE.scentCell + BALANCE.scentCell / 2;
        const y = iy * BALANCE.scentCell + BALANCE.scentCell / 2;
        if (!this.world.isWalkableFor(x, y, cfg.flight, cfg.swim)) continue;
        const dist = distance(animal.x, animal.y, x, y);
        if (dist > cfg.perception * cfg.scentRange) continue;
        const angleTo = Math.atan2(y - animal.y, x - animal.x);
        const windFactor = 0.72 + 0.55 * Math.max(0, -Math.cos(angleTo - this.wind.angle)) * this.wind.strength;
        const score = (amount / (dist + 45)) * windFactor;
        if (score > bestScore) {
          bestScore = score;
          best = { x, y, amount };
        }
      }
    }
    return best;
  }

  // ── Plants ────────────────────────────────────────────────────────

  private plantBiomeFactor(plant: Plant, cfg: PlantConfig): number {
    const biome = this.world.biomeIdAt(plant.x, plant.y);
    const home = cfg.habitats.includes(biome);
    return home ? 1 : 0.32;
  }

  private updatePlants(dt: number): void {
    const dtDays = dt / TIME.daySeconds;
    const calendar = this.getCalendar();
    const seasonGrowth = SEASONS[calendar.season].growth;
    const weatherGrowth = WEATHER[this.weather].growth;
    const lightFactor = 0.24 + calendar.sunFactor * 0.76;
    const heat = this.disaster?.type === 'heat';
    const cold = this.disaster?.type === 'cold';
    const drought = this.disaster?.type === 'drought';

    for (const plant of this.plants) {
      if (this.deadPlants.has(plant.id)) continue;
      const cfg = PLANT_CONFIG[plant.species];
      const cell = this.world.cellIndexAt(plant.x, plant.y);
      const moisture = this.moisture[cell] ?? 0.4;
      const fertility = this.fertility[cell] ?? 0.5;
      const scorch = this.scorch[cell] ?? 0;
      const scar = this.scar[cell] ?? 0;
      const biome = this.world.biomeIdAt(plant.x, plant.y);
      const biomeGrowth = BIOMES[biome].plantGrowth;
      const habitatFactor = this.plantBiomeFactor(plant, cfg);
      const moistureFactor = clamp((moisture - cfg.minMoisture) / 0.34, 0, 1.15);
      const fertilityFactor = 0.42 + fertility * 0.74;
      const scorchFactor = 1 - scorch * 0.62;
      const scarFactor = 1 - scar * 0.2;
      const climateFactor = heat ? 0.42 : cold ? 0.46 : 1;
      let growthFactor =
        moistureFactor *
        fertilityFactor *
        seasonGrowth *
        weatherGrowth *
        lightFactor *
        scorchFactor *
        scarFactor *
        biomeGrowth *
        habitatFactor *
        climateFactor;

      if (cfg.role === 'decomposer') {
        const cellLitter = this.litter[cell] ?? 0;
        if (cellLitter > 0.01) {
          const take = Math.min(cellLitter, cfg.litterUse * dtDays * (0.4 + plant.size));
          this.litter[cell] = cellLitter - take;
          this.fertility[cell] = clamp(fertility + take * 0.5, 0.08, 1);
          growthFactor *= 1.2;
        } else {
          growthFactor *= 0.35;
          plant.health = Math.max(0, plant.health - 0.05 * dtDays);
        }
      }

      if (growthFactor > 0.04) {
        const room = Math.max(0.02, cfg.maxSize - plant.size);
        plant.size = Math.min(
          cfg.maxSize,
          plant.size + cfg.growthPerDay * dtDays * growthFactor * (0.3 + room * 0.8),
        );
      }
      plant.age += dtDays;
      plant.cooldown -= dtDays;
      plant.sway += dt * 0.65;

      const stressed = moisture < cfg.minMoisture || scorch > 0.55 || scar > 0.6 || heat;
      if (stressed) {
        const dryness = clamp((cfg.minMoisture - moisture) / Math.max(0.01, cfg.minMoisture), 0, 1);
        plant.health -=
          (0.08 + dryness * 0.22 + (drought ? 0.06 : 0) + (heat ? 0.07 : 0) + scar * 0.05) * dtDays;
        plant.size = Math.max(0, plant.size - 0.026 * dtDays * (0.4 + dryness));
      } else if (moisture > cfg.minMoisture + 0.07 && fertility > 0.2) {
        plant.health = Math.min(1, plant.health + 0.13 * dtDays * (0.5 + calendar.sunFactor * 0.5));
      }
      if (this.weather === 'rain') plant.health = Math.min(1, plant.health + 0.035 * dtDays);

      this.moisture[cell] = clamp(moisture - 0.0035 * dtDays * plant.size * (1 - cfg.shade * 0.4), 0.015, 1);
      this.fertility[cell] = clamp(fertility - cfg.fertilityUse * 0.12 * dtDays * plant.size, 0.08, 1);

      if (plant.cooldown <= 0 && plant.size > cfg.maxSize * 0.62 && plant.health > 0.45) {
        this.trySpreadPlant(plant, cfg, calendar.season);
      }

      if (plant.health <= 0 || plant.size <= 0.02) {
        this.markPlantDead(plant);
      }
    }
  }

  private trySpreadPlant(plant: Plant, cfg: PlantConfig, season: Season): void {
    plant.cooldown = this.rng.range(cfg.spreadCooldownMin, cfg.spreadCooldownMax);
    if (this.countPlantSpecies(plant.species) >= cfg.maxPopulation || this.plants.length >= BALANCE.maxPlants) return;
    const sameSpecies = this.plantGrid.query(plant.x, plant.y, cfg.densityRadius, this.queryPlants);
    let nearby = 0;
    for (const other of sameSpecies) {
      if (other.id !== plant.id && other.species === plant.species && !this.deadPlants.has(other.id)) nearby += 1;
    }
    if (nearby >= cfg.densityLimit) return;
    const cell = this.world.cellIndexAt(plant.x, plant.y);
    const moisture = this.moisture[cell] ?? 0;
    if (moisture < cfg.minMoisture + 0.04) return;
    const seasonGrowth = SEASONS[season].growth;
    let chance = clamp(
      cfg.spreadPerDay * (0.5 + seasonGrowth * 0.5) * (0.6 + WEATHER[this.weather].growth * 0.4),
      0.04,
      0.9,
    );
    if (this.disaster?.type === 'heat' || this.disaster?.type === 'cold') chance *= 0.55;
    if (!this.rng.chance(chance)) return;

    const windAssist = cfg.seedType === 'wind' ? 1 + this.wind.strength * WIND.seedStrengthBias : 1;
    const prefersWind = (cfg.seedType === 'wind' || cfg.seedType === 'spore') && this.wind.strength > 0.28;
    for (let attempt = 0; attempt < 7; attempt += 1) {
      const angle = prefersWind && this.rng.chance(0.68)
        ? this.wind.angle + this.rng.range(-0.55, 0.55)
        : this.rng.range(0, Math.PI * 2);
      const radius = this.rng.range(18, cfg.spreadRadius * windAssist);
      const x = plant.x + Math.cos(angle) * radius;
      const y = plant.y + Math.sin(angle) * radius;
      if (!this.world.isPlantableAt(x, y)) continue;
      const targetBiome = this.world.biomeIdAt(x, y);
      if (!cfg.habitats.includes(targetBiome)) continue;
      const targetCell = this.world.cellIndexAt(x, y);
      if ((this.moisture[targetCell] ?? 0) < cfg.minMoisture + 0.02) continue;
      // Fire recovery rule: only pioneers can colonise hot, freshly burned ground.
      const maxScorch = cfg.pioneer ? 0.86 : 0.45;
      if ((this.scorch[targetCell] ?? 0) > maxScorch) continue;
      if (cfg.role === 'decomposer') {
        if ((this.litter[targetCell] ?? 0) < 0.02) continue;
        this.litter[targetCell] = Math.max(0, (this.litter[targetCell] ?? 0) - 0.02);
      }
      const close = this.plantGrid.query(x, y, 14, this.queryPlants);
      if (close.some((other) => !this.deadPlants.has(other.id))) continue;
      const seedling = this.createPlant(plant.species, x, y, this.rng.range(0.08, 0.18), false);
      this.plantGrid.insert(seedling);
      this.totals.plantBirths += 1;
      this.pushEffect('place', x, y, 0.65, cfg.accent);
      return;
    }
  }

  private createPlant(species: PlantSpecies, x: number, y: number, size: number, matureish: boolean): Plant {
    const cfg = PLANT_CONFIG[species];
    const plant: Plant = {
      id: this.nextId++,
      species,
      x,
      y,
      age: matureish ? this.rng.range(0.4, 1.4) : 0,
      size: clamp(size, 0.04, cfg.maxSize),
      health: matureish ? 1 : 0.75,
      cooldown: this.rng.range(cfg.spreadCooldownMin, cfg.spreadCooldownMax),
      variant: this.rng.next(),
      sway: this.rng.range(0, Math.PI * 2),
    };
    this.plants.push(plant);
    this.plantById.set(plant.id, plant);
    return plant;
  }

  private markPlantDead(plant: Plant): void {
    if (this.deadPlants.has(plant.id)) return;
    this.deadPlants.add(plant.id);
    this.totals.plantDeaths += 1;
    const cell = this.world.cellIndexAt(plant.x, plant.y);
    this.fertility[cell] = clamp((this.fertility[cell] ?? 0) + plant.size * 0.014, 0, 1);
    if (PLANT_CONFIG[plant.species].role !== 'decomposer') {
      this.addLitter(plant.x, plant.y, 0.055 + plant.size * 0.075);
    }
    this.pushEffect('death', plant.x, plant.y, 0.7, PLANT_CONFIG[plant.species].darkColor);
  }

  // ── Animals ───────────────────────────────────────────────────────

  private updateAnimals(dt: number): void {
    const dtDays = dt / TIME.daySeconds;
    const calendar = this.getCalendar();
    const animalCount = this.animals.length;
    for (let i = 0; i < animalCount; i += 1) {
      const animal = this.animals[i];
      if (!animal || this.deadAnimals.has(animal.id)) continue;
      const cfg = ANIMAL_CONFIG[animal.species];
      animal.age += dtDays;
      animal.lastMeal += dtDays;
      animal.reproCooldown = Math.max(0, animal.reproCooldown - dtDays);
      animal.attackTimer = Math.max(0, animal.attackTimer - dtDays);
      animal.decisionTimer -= dt;
      animal.movementPhase += dt * (animal.state === 'rest' || animal.state === 'sleep' ? 0.6 : 2.2);
      this.updateMemory(animal, dtDays);

      const wantsSleep = this.shouldSleep(animal, cfg, calendar);
      if (animal.state === 'sleep') {
        // Sleeping prey still wake if a predator closes in.
        const threatNow = (this.tickCount + animal.id) % 4 === 0 ? this.findThreat(animal, cfg) : null;
        if (threatNow) {
          animal.state = 'flee';
          this.clearTarget(animal);
          this.clearGoal(animal);
          animal.wanderAngle = Math.atan2(animal.y - threatNow.y, animal.x - threatNow.x);
          animal.decisionTimer = this.rng.range(0.25, 0.6);
        } else if (!wantsSleep) {
          animal.state = 'wander';
          animal.decisionTimer = 0;
        }
      } else if (wantsSleep && !this.hasNearbyThreat(animal, cfg)) {
        animal.state = 'sleep';
        this.clearTarget(animal);
        this.clearGoal(animal);
      }

      let drain = cfg.energyDrainPerDay;
      if (animal.state === 'hunt' || animal.state === 'flee') drain *= 1.5;
      else if (animal.state === 'sleep') drain *= 0.35;
      else if (animal.state === 'ambush') drain *= 0.6;
      else if (animal.state === 'rest') drain *= 0.5;
      else if (animal.state === 'wander' || animal.state === 'seekFood') drain *= 1.12;
      if (this.weather === 'rain' || this.weather === 'wind') drain *= 0.95;
      if (animal.sick) drain *= 1.35;
      if (animal.gestation > 0) drain *= 1.16;
      const biome = this.world.biomeIdAt(animal.x, animal.y);
      const atHome = cfg.habitats.includes(biome) || (biome === 'lake' && cfg.swim);
      if (!atHome) drain *= 1.28;
      drain *= 1 + animal.injury * BALANCE.injuryDrain;
      if (this.disaster?.type === 'heat') drain *= 1.22;
      if (this.disaster?.type === 'cold') drain *= 1.18;

      if (animal.state === 'sleep') {
        const recovery = cfg.sleepRecovery * (1 + animal.injury * 0.25);
        animal.energy = Math.min(1, animal.energy + recovery * dtDays);
      } else if (animal.state === 'rest') {
        const nestBonus =
          animal.nestX !== null && animal.nestY !== null && distance(animal.x, animal.y, animal.nestX, animal.nestY) < 48
            ? BALANCE.nestRestBonus
            : 0;
        animal.energy = Math.min(1, animal.energy + cfg.sleepRecovery * (0.55 + nestBonus) * dtDays);
      }
      if (animal.energy <= 0) {
        animal.health -= BALANCE.starvationDamage * dtDays;
      } else {
        animal.energy = Math.max(0, animal.energy - drain * dtDays);
      }

      if (animal.injury > 0) {
        animal.injuryTimer = Math.max(0, animal.injuryTimer - dtDays);
        animal.woundedAge += dtDays;
        if (animal.energy > 0.5 && !animal.sick) {
          animal.injury = Math.max(0, animal.injury - BALANCE.injuryHealPerDay * dtDays);
        } else {
          animal.health -= animal.injury * 0.03 * dtDays;
        }
        if (animal.injury <= 0.001) animal.injury = 0;
      }

      if (animal.venom > 0) {
        animal.health -= BALANCE.venomDamagePerDay * animal.venom * dtDays;
        animal.venom = Math.max(0, animal.venom - 0.14 * dtDays);
        if (this.rng.chance(0.02 * dtDays * 10)) {
          this.pushEffect('injury', animal.x, animal.y - 10, 0.6, '#b8e06a');
        }
      }

      if (animal.sick) {
        animal.health -= BALANCE.diseaseDamage * dtDays;
        animal.energy = Math.max(0, animal.energy - 0.035 * dtDays);
        animal.infection += dtDays;
        if (animal.health < 0.35 && this.rng.chance(0.09 * dtDays * 10)) {
          animal.health -= 0.14 * dtDays;
        }
        if (this.rng.chance(0.032 * dtDays)) {
          animal.sick = false;
          animal.infection = 0;
        }
      } else if (animal.energy > 0.58 && animal.injury < 0.2) {
        animal.health = Math.min(1, animal.health + BALANCE.animalHealRate * dtDays);
      }

      if (animal.age > animal.lifespan * BALANCE.oldAgeFraction) {
        animal.health -= BALANCE.oldAgeDamage * dtDays;
      }

      if (animal.gestation > 0) {
        animal.gestation -= dtDays;
        if (animal.gestation <= 0) {
          animal.gestation = 0;
          this.giveBirth(animal);
        }
      }

      if (animal.health <= 0) {
        const cause: DeathCause =
          animal.venom > 0.2
            ? 'injury'
            : animal.age >= animal.lifespan * 0.92
              ? 'age'
              : animal.energy <= 0
                ? 'starvation'
                : animal.sick
                  ? 'disease'
                  : animal.injury > 0.4
                    ? 'injury'
                    : this.disaster?.type === 'heat'
                      ? 'heat'
                      : this.disaster?.type === 'cold'
                        ? 'cold'
                        : 'unknown';
        this.killAnimal(animal, cause);
        continue;
      }
      if (animal.age >= animal.lifespan) {
        this.killAnimal(animal, 'age');
        continue;
      }

      if (animal.decisionTimer <= 0) this.decideAnimal(animal, cfg);
      this.moveAndAct(animal, cfg, dt);
    }
  }

  /** Diurnal/nocturnal/crepuscular sleep windows, driven by the live sun factor. */
  private shouldSleep(animal: Animal, cfg: AnimalConfig, calendar: CalendarInfo): boolean {
    if (this.disaster?.type === 'fire') return false;
    if (animal.energy < 0.3) return false;
    if (animal.state === 'flee' || animal.state === 'hunt' || animal.state === 'stalk') return false;
    const sun = calendar.sunFactor;
    switch (cfg.activity) {
      case 'diurnal':
        return sun < 0.06;
      case 'nocturnal':
        return sun > 0.5;
      case 'crepuscular':
        return (sun > 0.55 && calendar.hour >= 11 && calendar.hour < 15) || sun < 0.02;
      case 'cathemeral':
        return sun < 0.02 || (sun > 0.4 && animal.id % 5 === 0);
      default:
        return false;
    }
  }

  private decideAnimal(animal: Animal, cfg: AnimalConfig): void {
    animal.decisionTimer = this.rng.range(0.55, 1.25);
    if (animal.state === 'sleep') return;

    // Wake check: something is hunting nearby.
    const threat = this.findThreat(animal, cfg);
    if (threat) {
      const pack = this.groupSizeOf(animal);
      animal.state = 'flee';
      animal.targetId = null;
      animal.targetType = null;
      this.clearGoal(animal);
      animal.wanderAngle = Math.atan2(animal.y - threat.y, animal.x - threat.x) + this.rng.range(-0.25, 0.25);
      animal.decisionTimer = this.rng.range(0.3, 0.7);
      animal.energy = Math.max(0.05, animal.energy - 0.004);
      if (pack > 2 && this.rng.chance(0.25)) {
        this.pushEffect('warning', animal.x, animal.y - 8, 0.5, '#ffe6a7');
      }
      return;
    }

    const hungry = animal.energy < cfg.hungerThreshold;
    if (hungry) {
      if (cfg.role !== 'herbivore' && cfg.canHunt.length > 0) {
        const prey = this.findPrey(animal, cfg);
        if (prey) {
          this.startHunt(animal, prey, cfg);
          return;
        }
      }
      if (cfg.preferredFood.length > 0) {
        const food = this.findFood(animal, cfg);
        if (food) {
          animal.state = 'seekFood';
          animal.targetId = food.id;
          animal.targetType = 'plant';
          this.clearGoal(animal);
          animal.decisionTimer = this.rng.range(0.7, 1.25);
          return;
        }
      }
      const goal = this.nextGoal(animal, cfg);
      if (goal) {
        animal.state = 'seekFood';
        animal.targetId = null;
        animal.targetType = null;
        this.setGoal(animal, goal.x, goal.y, goal.kind);
        animal.decisionTimer = this.rng.range(1.5, 3.2);
        return;
      }
    }

    if (this.canReproduce(animal, cfg)) {
      const mate = this.findMate(animal, cfg);
      if (mate) {
        this.beginCourtship(animal, mate, cfg);
        return;
      }
    }

    if (cfg.buildsNest && animal.nestX !== null && animal.nestY !== null && animal.energy < 0.82) {
      const nestDistance = distance(animal.x, animal.y, animal.nestX, animal.nestY);
      if (nestDistance > 220) {
        this.setGoal(animal, animal.nestX, animal.nestY, 'nest');
        animal.state = 'seekFood';
        animal.targetId = null;
        animal.targetType = null;
        animal.decisionTimer = this.rng.range(1.4, 2.6);
        return;
      }
      if (nestDistance < 90) {
        animal.state = 'rest';
        this.clearTarget(animal);
        this.clearGoal(animal);
        animal.decisionTimer = this.rng.range(1.4, 3.2);
        return;
      }
    }

    if (this.rng.chance(0.13) && animal.energy > 0.55) {
      animal.state = 'rest';
      this.clearTarget(animal);
      this.clearGoal(animal);
      animal.decisionTimer = this.rng.range(1.2, 2.9);
      return;
    }

    this.steerHerd(animal, cfg);
    animal.state = 'wander';
    this.clearTarget(animal);
    this.clearGoal(animal);
    if (!this.rng.chance(0.55)) animal.wanderAngle = this.rng.range(0, Math.PI * 2);
  }

  private startHunt(predator: Animal, prey: Animal, cfg: AnimalConfig): void {
    const d = distance(predator.x, predator.y, prey.x, prey.y);
    predator.targetId = prey.id;
    predator.targetType = 'animal';
    const unaware = prey.state !== 'flee' && prey.state !== 'hunt' && prey.state !== 'stalk';
    if (cfg.ambush && unaware && d < cfg.perception * 0.85) {
      predator.state = d > cfg.eatRadius + 46 ? 'stalk' : 'ambush';
      predator.ambushTimer = d > cfg.eatRadius + 46 ? 0 : this.rng.range(0.7, 1.8);
    } else {
      predator.state = 'hunt';
    }
    predator.decisionTimer = this.rng.range(0.4, 0.9);
    this.remember(predator, 'prey', prey.x, prey.y, 0.9);
    if (cfg.cooperative) this.rallyPack(predator, prey);
  }

  private rallyPack(predator: Animal, prey: Animal): void {
    const nearby = this.animalGrid.query(predator.x, predator.y, 260, this.queryAnimals);
    for (const mate of nearby) {
      if (mate.id === predator.id || mate.species !== predator.species) continue;
      if (mate.packId !== predator.packId || mate.state === 'flee') continue;
      if (mate.energy > 0.86 || mate.state === 'hunt') continue;
      mate.state = 'hunt';
      mate.targetId = prey.id;
      mate.targetType = 'animal';
      mate.decisionTimer = this.rng.range(0.5, 1.2);
    }
  }

  private hasNearbyThreat(animal: Animal, cfg: AnimalConfig): boolean {
    return this.findThreat(animal, cfg) !== null;
  }

  private findThreat(animal: Animal, cfg: AnimalConfig): Animal | null {
    const predators = this.predatorTable.get(animal.species);
    if (!predators || predators.length === 0) return null;
    const group = this.groupSizeOf(animal);
    const radius = cfg.perception * 0.85 + group * cfg.vigilance;
    const nearby = this.animalGrid.query(animal.x, animal.y, radius, this.queryAnimals);
    let closest: Animal | null = null;
    let closestD = Infinity;
    for (const other of nearby) {
      if (other.id === animal.id || this.deadAnimals.has(other.id)) continue;
      if (!predators.includes(other.species)) continue;
      if (other.state === 'sleep' || other.energy < 0.18) continue;
      const d = distanceSq(animal.x, animal.y, other.x, other.y);
      if (d < closestD) {
        closest = other;
        closestD = d;
      }
    }
    return closest;
  }

  private findFood(animal: Animal, cfg: AnimalConfig): Plant | null {
    const nearby = this.plantGrid.query(animal.x, animal.y, cfg.perception, this.queryPlants);
    let best: Plant | null = null;
    let bestScore = Infinity;
    for (const plant of nearby) {
      if (this.deadPlants.has(plant.id) || plant.size < 0.05) continue;
      if (!cfg.preferredFood.includes(plant.species)) continue;
      const cell = this.world.cellIndexAt(plant.x, plant.y);
      if ((this.scorch[cell] ?? 0) > 0.55) continue;
      const preferredIndex = cfg.preferredFood.indexOf(plant.species);
      const dist = distance(animal.x, animal.y, plant.x, plant.y);
      let score = dist + preferredIndex * 16 + (1 - plant.size) * 18;
      if (this.memoryNear(animal, 'food', plant.x, plant.y, 90)) score -= 24;
      if (plant.health < 0.3) score += 14;
      if (score < bestScore) {
        best = plant;
        bestScore = score;
      }
    }
    return best;
  }

  private nextGoal(animal: Animal, cfg: AnimalConfig): { x: number; y: number; kind: 'food' | 'prey' | 'nest' } | null {
    if (cfg.role !== 'herbivore' && cfg.canHunt.length > 0) {
      const preyMemory = this.bestMemory(animal, 'prey');
      if (preyMemory) return { x: preyMemory.x, y: preyMemory.y, kind: 'prey' };
      const preyScent = this.scanScent(animal, cfg, 'prey');
      if (preyScent) return { x: preyScent.x, y: preyScent.y, kind: 'prey' };
    }
    if (cfg.preferredFood.length > 0) {
      const foodMemory = this.bestMemory(animal, 'food');
      if (foodMemory) return { x: foodMemory.x, y: foodMemory.y, kind: 'food' };
      const foodScent = this.scanScent(animal, cfg, 'food');
      if (foodScent) return { x: foodScent.x, y: foodScent.y, kind: 'food' };
    }
    const nestMemory = this.bestMemory(animal, 'nest');
    if (nestMemory) return { x: nestMemory.x, y: nestMemory.y, kind: 'nest' };
    return null;
  }

  private findPrey(predator: Animal, cfg: AnimalConfig): Animal | null {
    const nearby = this.animalGrid.query(predator.x, predator.y, cfg.perception, this.queryAnimals);
    let best: Animal | null = null;
    let bestScore = Infinity;
    for (const prey of nearby) {
      if (prey.id === predator.id || this.deadAnimals.has(prey.id)) continue;
      if (!cfg.canHunt.includes(prey.species)) continue;
      const preyCfg = ANIMAL_CONFIG[prey.species];
      const d = distance(predator.x, predator.y, prey.x, prey.y);
      let score = d + preyCfg.defense * 55;
      if (prey.age < preyCfg.matureAge) score -= 16;
      if (prey.state === 'sleep') score -= 26;
      if (prey.injury > 0.15) score -= 12;
      if (preyCfg.flight && !cfg.flight) score += 55;
      if (preyCfg.swim && !cfg.swim) score += 18;
      if (this.memoryNear(predator, 'prey', prey.x, prey.y, 120)) score -= 14;
      if (score < bestScore) {
        best = prey;
        bestScore = score;
      }
    }
    return best;
  }

  private findMate(animal: Animal, cfg: AnimalConfig): Animal | null {
    if (this.countSpecies(animal.species) >= cfg.maxPopulation || this.animals.length >= BALANCE.maxAnimals) return null;
    const nearby = this.animalGrid.query(animal.x, animal.y, cfg.mateRadius, this.queryAnimals);
    let best: Animal | null = null;
    let bestD = Infinity;
    for (const other of nearby) {
      if (other.id === animal.id || other.species !== animal.species) continue;
      if (this.deadAnimals.has(other.id) || !this.canReproduce(other, cfg)) continue;
      const d = distanceSq(animal.x, animal.y, other.x, other.y);
      if (d < bestD) {
        best = other;
        bestD = d;
      }
    }
    return best;
  }

  private canReproduce(animal: Animal, cfg: AnimalConfig): boolean {
    return (
      animal.age >= cfg.matureAge &&
      animal.age <= animal.lifespan * 0.88 &&
      animal.reproCooldown <= 0 &&
      animal.gestation <= 0 &&
      animal.energy >= cfg.mateEnergy &&
      animal.health > 0.68 &&
      animal.injury < 0.5 &&
      !animal.sick &&
      animal.state !== 'sleep'
    );
  }

  private beginCourtship(first: Animal, second: Animal, cfg: AnimalConfig): void {
    if (this.deadAnimals.has(first.id) || this.deadAnimals.has(second.id)) return;
    const mother = this.rng.chance(0.5) ? first : second;
    const population = this.countSpecies(first.species);
    const density = population / Math.max(1, cfg.maxPopulation);
    const densityFactor = density < 0.35 ? 0.62 : density > 0.78 ? 1.28 : 1;
    mother.gestation = cfg.gestation * this.rng.range(0.9, 1.12);
    first.reproCooldown = cfg.reproCooldown * densityFactor * this.rng.range(0.85, 1.18);
    second.reproCooldown = first.reproCooldown;
    first.energy = Math.max(0, first.energy - 0.06);
    second.energy = Math.max(0, second.energy - 0.06);
    first.state = 'rest';
    second.state = 'rest';
    first.decisionTimer = this.rng.range(1.5, 2.8);
    second.decisionTimer = first.decisionTimer;
    if (cfg.buildsNest) this.buildNest(mother, cfg);
    this.pushEffect('mate', mother.x, mother.y - 12, 1.6, '#ffb2bd');
    if (this.rng.chance(0.24)) {
      this.addEvent('nature', `${cfg.plural} pair up in a quiet corner of the island.`);
    }
  }

  private buildNest(animal: Animal, cfg: AnimalConfig): void {
    if (animal.nestX !== null && animal.nestY !== null) return;
    for (let attempt = 0; attempt < 26; attempt += 1) {
      const angle = this.rng.range(0, Math.PI * 2);
      const radius = this.rng.range(18, 78);
      const x = animal.x + Math.cos(angle) * radius;
      const y = animal.y + Math.sin(angle) * radius;
      if (!this.world.isWalkableFor(x, y, cfg.flight, cfg.swim)) continue;
      if (cfg.nestBiome && this.world.biomeIdAt(x, y) !== cfg.nestBiome && this.rng.chance(0.7)) continue;
      animal.nestX = x;
      animal.nestY = y;
      animal.homeX = x;
      animal.homeY = y;
      this.remember(animal, 'nest', x, y, 1);
      this.pushEffect('nest', x, y, 1.6, '#e0c48d');
      if (this.rng.chance(0.5)) {
        this.addEvent('nature', `A ${this.animalName(animal.species)} settles a nest in the ${this.world.biomeIdAt(x, y)}.`);
      }
      return;
    }
  }

  private giveBirth(mother: Animal): void {
    const cfg = ANIMAL_CONFIG[mother.species];
    if (this.countSpecies(mother.species) >= cfg.maxPopulation || this.animals.length >= BALANCE.maxAnimals) return;
    let count = this.rng.int(cfg.offspringMin, cfg.offspringMax);
    while (
      count > 1 &&
      (this.countSpecies(mother.species) + count > cfg.maxPopulation ||
        this.animals.length + count > BALANCE.maxAnimals)
    ) {
      count -= 1;
    }
    let born = 0;
    const hasNest = mother.nestX !== null && mother.nestY !== null;
    for (let i = 0; i < count; i += 1) {
      let x = (hasNest ? (mother.nestX as number) : mother.x) + this.rng.range(-16, 16);
      let y = (hasNest ? (mother.nestY as number) : mother.y) + this.rng.range(-16, 16);
      if (!this.world.isWalkableFor(x, y, cfg.flight, cfg.swim)) {
        x = mother.x;
        y = mother.y;
      }
      const baby = this.createAnimal(mother.species, x, y, 0);
      baby.energy = this.rng.range(0.52, 0.68);
      baby.health = this.rng.range(0.82, 1);
      baby.reproCooldown = cfg.reproCooldown;
      baby.sick = mother.sick && this.rng.chance(0.45);
      baby.packId = cfg.groupSize > 1 ? mother.packId : this.newPackId();
      this.animals.push(baby);
      this.animalById.set(baby.id, baby);
      this.pushEffect('birth', x, y - 8, 1.7, '#ffe6a7');
      born += 1;
    }
    if (born > 0) {
      this.totals.births += born;
      this.totals.birthsBy[mother.species] += born;
      const babyWord = born === 1 ? cfg.babyName : `${cfg.babyName}s`;
      this.addEvent(
        'birth',
        born === 1
          ? `A ${this.animalName(mother.species)} welcomes a ${babyWord} into the world.`
          : `A ${this.animalName(mother.species)} welcomes ${born} ${babyWord} into the world.`,
      );
    }
  }

  private createAnimal(species: AnimalSpecies, x: number, y: number, age: number): Animal {
    const cfg = ANIMAL_CONFIG[species];
    const lifespan = this.rng.range(cfg.lifespanMin, cfg.lifespanMax);
    return {
      id: this.nextId++,
      species,
      x,
      y,
      age,
      lifespan: Math.max(lifespan, age + 2),
      energy: this.rng.range(0.7, 0.9),
      health: this.rng.range(0.9, 1),
      state: 'wander',
      targetId: null,
      targetType: null,
      wanderAngle: this.rng.range(0, Math.PI * 2),
      decisionTimer: this.rng.range(0.2, 1.2),
      attackTimer: 0,
      movementPhase: this.rng.range(0, Math.PI * 2),
      facing: this.rng.chance(0.5) ? 1 : -1,
      reproCooldown: age >= cfg.matureAge ? this.rng.range(0.2, 0.7) : Math.max(0.2, cfg.matureAge - age),
      gestation: 0,
      sick: false,
      infection: 0,
      variant: this.rng.next(),
      lastMeal: 0,
      injury: 0,
      venom: 0,
      injuryTimer: 0,
      memory: [],
      packId: 0,
      nestX: null,
      nestY: null,
      homeX: x,
      homeY: y,
      sleepTimer: 0,
      restTimer: 0,
      ambushTimer: 0,
      goalX: null,
      goalY: null,
      goalKind: null,
      woundedAge: 0,
    };
  }

  private killAnimal(animal: Animal, cause: DeathCause, customMessage?: string): void {
    if (this.deadAnimals.has(animal.id)) return;
    this.deadAnimals.add(animal.id);
    this.totals.deaths += 1;
    this.totals.deathsBy[cause] = (this.totals.deathsBy[cause] ?? 0) + 1;
    this.addLitter(animal.x, animal.y, 0.12);
    this.pushEffect('death', animal.x, animal.y, cause === 'predation' ? 0.9 : 1.4, ANIMAL_CONFIG[animal.species].accent);
    this.addEvent(cause === 'predation' ? 'hunt' : 'death', customMessage ?? this.deathMessage(animal, cause));
  }

  private deathMessage(animal: Animal, cause: DeathCause): string {
    const name = this.animalName(animal.species);
    switch (cause) {
      case 'age':
        return `An old ${name} lies down for the last time. The island remembers.`;
      case 'starvation':
        return `A ${name} starves as the meadows thin.`;
      case 'disease':
        return `A ${name} succumbs to sickness.`;
      case 'fire':
        return `A ${name} is lost to the wildfire.`;
      case 'flood':
        return `Floodwater claims a ${name}.`;
      case 'heat':
        return `A ${name} collapses under the killing heat.`;
      case 'cold':
        return `A ${name} freezes in the cold snap.`;
      case 'landslide':
        return `A ${name} is buried by a landslide.`;
      case 'earthquake':
        return `A ${name} is lost in the shaking earth.`;
      case 'injury':
        return `A ${name} dies of its wounds.`;
      case 'predation':
        return `A ${name} is taken by a predator.`;
      case 'culled':
        return `A ${name} is removed by the keeper.`;
      default:
        return `A ${name} passes quietly into the island's soil.`;
    }
  }

  private animalName(species: AnimalSpecies): string {
    return ANIMAL_CONFIG[species].label.toLowerCase();
  }

  private animalStateLabel(animal: Animal): string {
    if (animal.state === 'sleep') return 'Sleeping';
    if (animal.sick) return 'Ill';
    const base =
      animal.state === 'hunt'
        ? 'Hunting'
        : animal.state === 'stalk'
          ? 'Stalking'
          : animal.state === 'ambush'
            ? 'Ambushing'
            : animal.state === 'flee'
              ? 'Fleeing'
              : animal.state === 'seekFood'
                ? 'Foraging'
                : animal.state === 'rest'
                  ? 'Resting'
                  : animal.state === 'court'
                    ? 'Courting'
                    : animal.state === 'nest'
                      ? 'At the nest'
                      : 'Wandering';
    if (animal.injury > 0.35 && animal.state !== 'flee') return `Wounded · ${base}`;
    if (animal.gestation > 0) return `Expecting · ${base}`;
    return base;
  }

  private groupSizeOf(animal: Animal): number {
    const cfg = ANIMAL_CONFIG[animal.species];
    if (cfg.groupSize <= 1) return 1;
    const nearby = this.animalGrid.query(animal.x, animal.y, 240, this.queryAnimals);
    let count = 1;
    for (const other of nearby) {
      if (other.id === animal.id || this.deadAnimals.has(other.id)) continue;
      if (other.species === animal.species && other.packId === animal.packId) count += 1;
    }
    return count;
  }

  private countSpecies(species: AnimalSpecies): number {
    let count = 0;
    for (const animal of this.animals) {
      if (animal.species === species && !this.deadAnimals.has(animal.id)) count += 1;
    }
    return count;
  }

  private countPlantSpecies(species: PlantSpecies): number {
    let count = 0;
    for (const plant of this.plants) {
      if (plant.species === species && !this.deadPlants.has(plant.id)) count += 1;
    }
    return count;
  }

  private newPackId(): number {
    return this.nextPackId++;
  }

  private preyScarcity(predator: Animal, cfg: AnimalConfig): number {
    let preyCount = 0;
    for (const prey of cfg.canHunt) preyCount += this.countSpecies(prey);
    const predatorCount = Math.max(1, this.countSpecies(predator.species));
    return clamp(preyCount / (4 + predatorCount * 8), 0.3, 1.12);
  }

  // ── Memory ─────────────────────────────────────────────────────────

  private remember(animal: Animal, kind: 'food' | 'prey' | 'nest', x: number, y: number, strength: number): void {
    const cfg = ANIMAL_CONFIG[animal.species];
    if (cfg.memorySkill <= 0) return;
    for (const entry of animal.memory) {
      if (entry.kind === kind && distanceSq(entry.x, entry.y, x, y) < 45 * 45) {
        entry.strength = Math.max(entry.strength, strength);
        entry.age = 0;
        return;
      }
    }
    animal.memory.push({ x, y, kind, strength: clamp(strength * (0.6 + cfg.memorySkill * 0.6), 0, 1), age: 0 });
    while (animal.memory.length > MEMORY_LIMIT) {
      let weakest = 0;
      for (let i = 1; i < animal.memory.length; i += 1) {
        const current = animal.memory[i];
        const best = animal.memory[weakest];
        if (current && best && current.strength < best.strength) weakest = i;
      }
      animal.memory.splice(weakest, 1);
    }
  }

  private memoryNear(animal: Animal, kind: 'food' | 'prey' | 'nest', x: number, y: number, radius: number): boolean {
    return animal.memory.some(
      (entry) => entry.kind === kind && entry.strength > 0.2 && distanceSq(entry.x, entry.y, x, y) < radius * radius,
    );
  }

  private bestMemory(animal: Animal, kind: 'food' | 'prey' | 'nest'): MemoryEntry | null {
    let best: MemoryEntry | null = null;
    for (const entry of animal.memory) {
      if (entry.kind !== kind || entry.strength < 0.24) continue;
      if (!this.world.isWalkableFor(entry.x, entry.y, ANIMAL_CONFIG[animal.species].flight, ANIMAL_CONFIG[animal.species].swim)) continue;
      if (!best || entry.strength > best.strength) best = entry;
    }
    return best;
  }

  private updateMemory(animal: Animal, dtDays: number): void {
    if (animal.memory.length === 0) return;
    const cfg = ANIMAL_CONFIG[animal.species];
    const kept: MemoryEntry[] = [];
    for (const entry of animal.memory) {
      entry.age += dtDays;
      entry.strength -= BALANCE.memoryDecayPerDay * dtDays * (1 - cfg.memorySkill * 0.4);
      if (entry.strength > 0.05) kept.push(entry);
    }
    animal.memory = kept;
  }

  private setGoal(animal: Animal, x: number, y: number, kind: GoalKind): void {
    animal.goalX = x;
    animal.goalY = y;
    animal.goalKind = kind;
  }

  private clearGoal(animal: Animal): void {
    animal.goalX = null;
    animal.goalY = null;
    animal.goalKind = null;
  }

  private clearTarget(animal: Animal): void {
    animal.targetId = null;
    animal.targetType = null;
  }

  // ── Movement and actions ──────────────────────────────────────────

  private moveAndAct(animal: Animal, cfg: AnimalConfig, dt: number): void {
    if (animal.state === 'sleep') return;
    if (animal.state === 'flee') {
      const fleeSpeed = cfg.flight ? cfg.flySpeed : cfg.fleeSpeed;
      const moved = this.moveAnimal(animal, animal.wanderAngle, fleeSpeed, dt, cfg);
      if (!moved) {
        animal.wanderAngle = this.world.nearestLandDirection(animal.x, animal.y) + this.rng.range(-0.8, 0.8);
        animal.decisionTimer = Math.min(animal.decisionTimer, 0.2);
      }
      return;
    }
    if (animal.state === 'hunt' || animal.state === 'stalk' || animal.state === 'ambush') {
      this.updateHunt(animal, cfg, dt);
      return;
    }
    if (animal.state === 'seekFood') {
      this.updateForage(animal, cfg, dt);
      return;
    }
    if (animal.state === 'rest') {
      animal.restTimer += dt;
      if (animal.restTimer > 2.6 && animal.energy > 0.8) {
        animal.restTimer = 0;
        animal.state = 'wander';
        animal.decisionTimer = 0;
      }
      return;
    }
    if (animal.state === 'court' || animal.state === 'nest') return;

    const wanderSpeed = cfg.flight ? cfg.flySpeed * 0.35 : cfg.moveSpeed * 0.55;
    this.moveAnimal(animal, animal.wanderAngle, wanderSpeed, dt, cfg);
    const homeDistance = distance(animal.x, animal.y, animal.homeX, animal.homeY);
    if (homeDistance > 620) {
      animal.wanderAngle = Math.atan2(animal.homeY - animal.y, animal.homeX - animal.x);
    } else if (this.rng.chance(0.02)) {
      animal.wanderAngle += this.rng.range(-0.8, 0.8);
    }
  }

  private updateHunt(animal: Animal, cfg: AnimalConfig, dt: number): void {
    const prey = animal.targetId === null ? null : this.animalById.get(animal.targetId);
    if (!prey || this.deadAnimals.has(prey.id)) {
      animal.state = 'wander';
      this.clearTarget(animal);
      animal.decisionTimer = 0;
      return;
    }
    const d = distance(animal.x, animal.y, prey.x, prey.y);
    if (d > cfg.perception * 1.5) {
      animal.state = 'wander';
      this.clearTarget(animal);
      animal.decisionTimer = 0;
      return;
    }
    if (animal.state === 'stalk') {
      // A fleeing meal is no longer an ambush: give chase.
      if (prey.state === 'flee' || prey.state === 'hunt') {
        animal.state = 'hunt';
        return;
      }
      if (d <= cfg.eatRadius + 46) {
        animal.state = 'ambush';
        animal.ambushTimer = this.rng.range(0.9, 2.2);
        return;
      }
      const angle = Math.atan2(prey.y - animal.y, prey.x - animal.x);
      const moved = this.moveAnimal(animal, angle, cfg.moveSpeed * 0.5, dt, cfg);
      if (!moved) {
        animal.state = 'wander';
        this.clearTarget(animal);
        animal.wanderAngle = this.world.nearestLandDirection(animal.x, animal.y);
        animal.decisionTimer = 0;
      }
      return;
    }
    if (animal.state === 'ambush') {
      animal.ambushTimer -= dt;
      if (d <= cfg.eatRadius + 26) {
        this.attemptHunt(animal, prey, cfg);
        return;
      }
      if (animal.ambushTimer <= 0) {
        // Lunge from cover before the prey drifts away.
        if (d <= cfg.eatRadius + 70) {
          this.attemptHunt(animal, prey, cfg);
          return;
        }
        if (d < cfg.perception) animal.state = 'stalk';
        else {
          animal.state = 'wander';
          this.clearTarget(animal);
          animal.decisionTimer = 0;
        }
      }
      return;
    }
    if (d <= cfg.eatRadius + 5) {
      this.attemptHunt(animal, prey, cfg);
      return;
    }
    const angle = Math.atan2(prey.y - animal.y, prey.x - animal.x);
    const chaseSpeed = cfg.flight ? cfg.flySpeed * 0.92 : cfg.moveSpeed * 1.3;
    const moved = this.moveAnimal(animal, angle, chaseSpeed, dt, cfg);
    if (!moved) {
      animal.state = 'wander';
      this.clearTarget(animal);
      animal.wanderAngle = this.world.nearestLandDirection(animal.x, animal.y);
      animal.decisionTimer = 0;
    }
  }

  private updateForage(animal: Animal, cfg: AnimalConfig, dt: number): void {
    if (animal.targetId !== null && animal.targetType === 'plant') {
      const plant = this.plantById.get(animal.targetId);
      if (!plant || this.deadPlants.has(plant.id) || plant.size <= 0.02) {
        this.clearTarget(animal);
        animal.state = 'wander';
        animal.decisionTimer = 0;
        return;
      }
      const d = distance(animal.x, animal.y, plant.x, plant.y);
      if (d <= cfg.eatRadius + 7) {
        this.eatPlant(animal, plant, cfg, dt);
        return;
      }
      const angle = Math.atan2(plant.y - animal.y, plant.x - animal.x);
      const moved = this.moveAnimal(animal, angle, cfg.flight ? cfg.flySpeed * 0.55 : cfg.moveSpeed * 0.82, dt, cfg);
      if (!moved) {
        this.clearTarget(animal);
        animal.state = 'wander';
        animal.wanderAngle = this.world.nearestLandDirection(animal.x, animal.y);
        animal.decisionTimer = 0;
      }
      return;
    }

    if (animal.goalX === null || animal.goalY === null) {
      animal.state = 'wander';
      animal.decisionTimer = 0;
      return;
    }
    const d = distance(animal.x, animal.y, animal.goalX, animal.goalY);
    if (d > 26) {
      const angle = Math.atan2(animal.goalY - animal.y, animal.goalX - animal.x);
      const moved = this.moveAnimal(
        animal,
        angle,
        cfg.flight ? cfg.flySpeed * 0.6 : cfg.moveSpeed * 0.85,
        dt,
        cfg,
      );
      if (!moved) {
        this.clearGoal(animal);
        animal.state = 'wander';
        animal.wanderAngle = this.world.nearestLandDirection(animal.x, animal.y);
        animal.decisionTimer = 0;
      }
      return;
    }
    const goalKind = animal.goalKind;
    this.clearGoal(animal);
    if (goalKind === 'nest') {
      animal.state = 'nest';
      animal.restTimer = 0;
      animal.decisionTimer = this.rng.range(1.5, 3);
      return;
    }
    // Arrived at a remembered or smelled place: look for the meal again.
    if (goalKind === 'prey') {
      const prey = this.findPrey(animal, cfg);
      if (prey) {
        this.startHunt(animal, prey, cfg);
      } else {
        animal.state = 'wander';
        animal.decisionTimer = this.rng.range(0.4, 0.9);
      }
      return;
    }
    const food = this.findFood(animal, cfg);
    if (food) {
      animal.state = 'seekFood';
      animal.targetId = food.id;
      animal.targetType = 'plant';
      animal.decisionTimer = this.rng.range(0.6, 1.1);
    } else {
      animal.state = 'wander';
      animal.decisionTimer = this.rng.range(0.8, 1.8);
    }
  }

  private moveAnimal(animal: Animal, angle: number, speed: number, dt: number, cfg: AnimalConfig): boolean {
    const biome = this.world.biomeIdAt(animal.x, animal.y);
    let factor = 1;
    if (cfg.flight) {
      factor = 1;
    } else if (biome === 'lake') {
      factor = cfg.swim ? 0.62 : 0.22;
    } else {
      factor = BIOMES[biome].walkSpeed > 0 ? BIOMES[biome].walkSpeed : 0.55;
    }
    const atHome = cfg.habitats.includes(biome) || (biome === 'lake' && cfg.swim);
    if (!atHome) factor *= 0.78;
    if (animal.injury > 0) factor *= 1 - animal.injury * 0.45;
    if (animal.energy < 0.2) factor *= 0.85;

    const step = speed * dt * Math.max(0.12, factor);
    if (step <= 0.0001) return true;
    const dx = Math.cos(angle) * step;
    const dy = Math.sin(angle) * step;
    let nextX = animal.x + dx;
    let nextY = animal.y + dy;
    if (!this.world.isWalkableFor(nextX, nextY, cfg.flight, cfg.swim)) {
      if (this.world.isWalkableFor(animal.x + dx, animal.y, cfg.flight, cfg.swim)) {
        nextY = animal.y;
      } else if (this.world.isWalkableFor(animal.x, animal.y + dy, cfg.flight, cfg.swim)) {
        nextX = animal.x;
      } else {
        animal.wanderAngle = this.world.nearestLandDirection(animal.x, animal.y) + this.rng.range(-0.8, 0.8);
        animal.decisionTimer = Math.min(animal.decisionTimer, 0.2);
        return false;
      }
    }
    animal.x = clamp(nextX, 4, this.world.width - 4);
    animal.y = clamp(nextY, 4, this.world.height - 4);
    if (Math.abs(dx) > 0.001) animal.facing = dx >= 0 ? 1 : -1;
    return true;
  }

  private eatPlant(animal: Animal, plant: Plant, cfg: AnimalConfig, dt: number): void {
    const plantCfg = PLANT_CONFIG[plant.species];
    const amount = Math.min(plant.size, cfg.biteRate * dt);
    if (amount <= 0) return;
    plant.size = Math.max(0, plant.size - amount);
    plant.health = Math.max(0, plant.health - amount * 0.08);
    animal.energy = Math.min(1, animal.energy + amount * plantCfg.energyValue);
    animal.lastMeal = 0;
    animal.movementPhase += dt * 2;
    this.remember(animal, 'food', plant.x, plant.y, 0.7);

    // Animal-dispersed seed: birds, elephants and bears drop viable seed.
    if (cfg.category === 'bird' || cfg.sizeClass === 'huge' || cfg.role === 'omnivore') {
      if (this.rng.chance(0.022)) this.dropSeed(animal, plant.species);
    }

    if (plant.size <= 0.025) {
      this.markPlantDead(plant);
      this.clearTarget(animal);
      animal.state = animal.energy < cfg.hungerThreshold * 0.9 ? 'seekFood' : 'wander';
      if (animal.state === 'seekFood') animal.decisionTimer = 0;
    }
    if (animal.energy >= 0.94) {
      this.clearTarget(animal);
      animal.state = 'wander';
      animal.decisionTimer = this.rng.range(0.5, 1.4);
    }
    if (this.rng.chance(0.025)) {
      this.pushEffect('eat', plant.x, plant.y - 8, 0.65, PLANT_CONFIG[plant.species].accent);
    }
  }

  private dropSeed(animal: Animal, species: PlantSpecies): void {
    const cfg = PLANT_CONFIG[species];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const x = animal.x + this.rng.range(-44, 44);
      const y = animal.y + this.rng.range(-44, 44);
      if (!this.world.isPlantableAt(x, y)) continue;
      if (!cfg.habitats.includes(this.world.biomeIdAt(x, y))) continue;
      const cell = this.world.cellIndexAt(x, y);
      if ((this.scorch[cell] ?? 0) > 0.5) continue;
      if (this.plantGrid.query(x, y, 12, this.queryPlants).some((other) => !this.deadPlants.has(other.id))) continue;
      const seedling = this.createPlant(species, x, y, this.rng.range(0.07, 0.14), false);
      this.plantGrid.insert(seedling);
      this.totals.plantBirths += 1;
      this.pushEffect('place', x, y, 0.55, cfg.accent);
      return;
    }
  }

  private attemptHunt(predator: Animal, prey: Animal, cfg: AnimalConfig): void {
    if (predator.attackTimer > 0 || this.deadAnimals.has(prey.id)) return;
    predator.attackTimer = this.rng.range(0.035, 0.075);
    const preyCfg = ANIMAL_CONFIG[prey.species];
    const d = distance(predator.x, predator.y, prey.x, prey.y);
    const support = this.huntSupport(predator, prey);
    const ambushBonus = (predator.state === 'ambush' || predator.state === 'stalk') && d <= BALANCE.ambushRange ? 0.2 : 0;
    const youngBonus = prey.age < preyCfg.matureAge ? 0.1 : 0;
    const weakened = (1 - prey.energy) * 0.1 + (1 - prey.health) * 0.1 + prey.injury * 0.13 + prey.venom * 0.04;
    const sleeping = prey.state === 'sleep' ? 0.12 : 0;
    const defense = preyCfg.defense * (prey.state === 'flee' ? 0.78 : 1);
    const fleeing = prey.state === 'flee' ? 0.06 : 0;
    const scarcity = this.preyScarcity(predator, cfg);
    const chance = clamp(
      (0.4 + cfg.attackSkill * 0.55 + youngBonus + weakened + sleeping + ambushBonus + support - defense - fleeing) *
        scarcity,
      0.05,
      0.93,
    );

    if (this.rng.chance(chance)) {
      predator.energy = Math.min(1, predator.energy + preyCfg.nutrition);
      predator.health = Math.min(1, predator.health + 0.03);
      this.totals.predation += 1;
      this.remember(predator, 'prey', prey.x, prey.y, 1);
      const packNote = support > 0.05 ? ' with its pack' : '';
      this.killAnimal(
        prey,
        'predation',
        `A ${this.animalName(predator.species)}${packNote} brings down a ${this.animalName(prey.species)}.`,
      );
      this.pushEffect('hunt', prey.x, prey.y, 1.5, '#e8896b');
      predator.x = prey.x + this.rng.range(-8, 8);
      predator.y = prey.y + this.rng.range(-8, 8);
      predator.state = 'wander';
      this.clearTarget(predator);
      predator.decisionTimer = this.rng.range(1.4, 3.2);
      if (cfg.cooperative) this.shareKill(predator, preyCfg.nutrition);
      if (preyCfg.defense > 0.3 && this.rng.chance(preyCfg.defense * 0.35)) {
        this.wound(predator, preyCfg.injuryPower * 0.85, 0);
      }
      return;
    }

    prey.state = 'flee';
    prey.targetId = null;
    prey.targetType = null;
    prey.wanderAngle = Math.atan2(prey.y - predator.y, prey.x - predator.x);
    prey.decisionTimer = this.rng.range(0.25, 0.5);
    this.wound(prey, cfg.injuryPower * this.rng.range(0.45, 1), cfg.venomous ? 0.5 : 0);
    if (preyCfg.defense > 0.25 && this.rng.chance(preyCfg.defense * 0.4)) {
      this.wound(predator, preyCfg.injuryPower * 0.7, 0);
    }
    if (predator.state === 'ambush') {
      predator.state = 'stalk';
      predator.ambushTimer = 0;
    }
    predator.decisionTimer = this.rng.range(0.3, 0.65);
    this.pushEffect('warning', prey.x, prey.y - 10, 0.65, '#f4d7a4');
    if (this.rng.chance(0.14)) {
      this.addEvent('ecology', `A ${this.animalName(prey.species)} escapes a ${this.animalName(predator.species)} attack.`);
    }
  }

  private huntSupport(predator: Animal, prey: Animal): number {
    const cfg = ANIMAL_CONFIG[predator.species];
    if (!cfg.cooperative) return 0;
    const nearby = this.animalGrid.query(predator.x, predator.y, 190, this.queryAnimals);
    let count = 0;
    for (const mate of nearby) {
      if (mate.id === predator.id || mate.species !== predator.species) continue;
      if (mate.packId !== predator.packId) continue;
      if (mate.targetId === prey.id && (mate.state === 'hunt' || mate.state === 'stalk' || mate.state === 'ambush')) {
        count += 1;
      }
    }
    return Math.min(0.22, count * 0.07);
  }

  private shareKill(predator: Animal, nutrition: number): void {
    const nearby = this.animalGrid.query(predator.x, predator.y, 220, this.queryAnimals);
    for (const mate of nearby) {
      if (mate.id === predator.id || mate.species !== predator.species) continue;
      if (mate.packId !== predator.packId) continue;
      mate.energy = Math.min(1, mate.energy + nutrition * 0.35);
      mate.health = Math.min(1, mate.health + 0.015);
    }
  }

  private wound(animal: Animal, severity: number, venom: number): void {
    if (severity <= 0 && venom <= 0) return;
    animal.injury = clamp(Math.max(animal.injury, severity), 0, 0.97);
    animal.injuryTimer = Math.max(animal.injuryTimer, 1.2 + severity * 3);
    animal.woundedAge = 0;
    if (venom > 0) animal.venom = clamp(Math.max(animal.venom, venom), 0, 1);
    animal.health = Math.max(0, animal.health - severity * 0.12);
    if (this.rng.chance(0.35)) this.pushEffect('injury', animal.x, animal.y - 10, 0.8, '#e07a6a');
    if (animal.health <= 0) this.killAnimal(animal, 'injury');
  }

  private steerHerd(animal: Animal, cfg: AnimalConfig): void {
    if (cfg.groupSize <= 1) return;
    const nearby = this.animalGrid.query(animal.x, animal.y, 260, this.queryAnimals);
    let cx = 0;
    let cy = 0;
    let count = 0;
    let apartX = 0;
    let apartY = 0;
    for (const other of nearby) {
      if (other.id === animal.id || this.deadAnimals.has(other.id)) continue;
      if (other.species !== animal.species || other.packId !== animal.packId) continue;
      cx += other.x;
      cy += other.y;
      count += 1;
      if (distanceSq(animal.x, animal.y, other.x, other.y) < 46 * 46) {
        apartX += animal.x - other.x;
        apartY += animal.y - other.y;
      }
    }
    if (count === 0) {
      if (distance(animal.x, animal.y, animal.homeX, animal.homeY) > 320) {
        animal.wanderAngle = Math.atan2(animal.homeY - animal.y, animal.homeX - animal.x);
      }
      return;
    }
    cx /= count;
    cy /= count;
    const spread = distance(animal.x, animal.y, cx, cy);
    let angle = animal.wanderAngle;
    if (spread > 120) angle = Math.atan2(cy - animal.y, cx - animal.x);
    if (apartX !== 0 || apartY !== 0) {
      angle = Math.atan2(apartY, apartX);
    }
    animal.wanderAngle = angle + this.rng.range(-0.18, 0.18);
  }

  private recordTrails(dt: number): void {
    this.trailAccumulator += dt;
    if (this.trailAccumulator < BALANCE.trailSampleSeconds) return;
    this.trailAccumulator = 0;
    for (const animal of this.animals) {
      if (this.deadAnimals.has(animal.id)) continue;
      let trail = this.trails.get(animal.id);
      if (!trail) {
        trail = [];
        this.trails.set(animal.id, trail);
      }
      trail.push({ x: animal.x, y: animal.y, time: this.time });
      if (trail.length > BALANCE.trailLength) trail.shift();
    }
    for (const id of this.trails.keys()) {
      if (!this.animalById.has(id)) this.trails.delete(id);
    }
  }

  // ── Disasters ─────────────────────────────────────────────────────

  private triggerTimedDisaster(type: 'drought' | 'flood' | 'heat' | 'cold'): ActionResult {
    const center = { x: this.world.width / 2, y: this.world.height / 2 };
    const duration =
      type === 'drought'
        ? BALANCE.droughtDuration
        : type === 'flood'
          ? BALANCE.floodDuration
          : type === 'heat'
            ? BALANCE.heatDuration
            : BALANCE.coldDuration;
    const message =
      type === 'drought'
        ? 'A punishing drought begins. The soil cracks and the meadows go thirsty.'
        : type === 'flood'
          ? 'The waters rise. Low ground disappears beneath a silver flood.'
          : type === 'heat'
            ? 'A blistering heatwave settles over the island. Shade becomes survival.'
            : 'A killing cold snap rolls in. The island slows to a shiver.';
    const toast =
      type === 'drought'
        ? 'Drought conditions grip the island.'
        : type === 'flood'
          ? 'Floodwaters begin to swallow the lowlands.'
          : type === 'heat'
            ? 'Extreme heat bakes the island.'
            : 'An extreme cold snap freezes the island.';
    const color = type === 'heat' ? '#ffc46b' : type === 'cold' ? '#bfe6ff' : type === 'flood' ? '#7dd8e8' : '#ffb454';
    this.disaster = {
      type,
      species: null,
      remaining: duration,
      elapsed: 0,
      startX: center.x,
      startY: center.y,
      fireCells: [],
      radius: 0,
      severity: 1,
    };
    this.addEvent('disaster', message);
    this.pushEffect('warning', center.x, type === 'flood' ? 650 : 430, 3, color);
    return { ok: true, message: toast, x: center.x, y: center.y };
  }

  private triggerDisease(): ActionResult {
    const candidates: AnimalSpecies[] = [];
    for (const species of ANIMAL_SPECIES) {
      if (this.countSpecies(species) >= 4) candidates.push(species);
    }
    if (candidates.length === 0) {
      return { ok: false, message: 'The island is too quiet for an outbreak to take hold.' };
    }
    const species = this.rng.pick(candidates);
    const pool = this.animals.filter((animal) => animal.species === species && !animal.sick && !this.deadAnimals.has(animal.id));
    if (pool.length === 0) return { ok: false, message: 'No healthy animals remain to carry the sickness.' };
    this.rng.shuffle(pool);
    const count = Math.min(pool.length, this.rng.int(3, 6));
    let x = 0;
    let y = 0;
    for (let i = 0; i < count; i += 1) {
      const animal = pool[i];
      if (!animal) continue;
      animal.sick = true;
      animal.infection = 0;
      x += animal.x;
      y += animal.y;
    }
    x /= count;
    y /= count;
    this.disaster = {
      type: 'disease',
      species,
      remaining: BALANCE.diseaseDuration,
      elapsed: 0,
      startX: x,
      startY: y,
      fireCells: [],
      radius: 0,
      severity: 1,
    };
    this.addEvent('disaster', `A sickness spreads among the ${ANIMAL_CONFIG[species].plural.toLowerCase()}.`);
    this.pushEffect('warning', x, y - 18, 3, '#b298ff');
    return { ok: true, message: `A sickness takes hold among the ${ANIMAL_CONFIG[species].plural.toLowerCase()}.`, x, y };
  }

  private updateDisease(dt: number): void {
    if (this.disaster?.type !== 'disease') return;
    this.diseaseAccumulator += dt;
    if (this.diseaseAccumulator < DISEASE_STEP) return;
    const elapsed = this.diseaseAccumulator;
    this.diseaseAccumulator = 0;
    const dtDays = elapsed / TIME.daySeconds;
    const radius = BALANCE.diseaseContagionRadius;
    let infected = 0;
    for (const animal of this.animals) {
      if (animal.sick && !this.deadAnimals.has(animal.id)) infected += 1;
    }
    if (infected === 0) {
      this.endDisaster();
      return;
    }
    for (const carrier of this.animals) {
      if (!carrier.sick || this.deadAnimals.has(carrier.id)) continue;
      const nearby = this.animalGrid.query(carrier.x, carrier.y, radius, this.queryAnimals);
      for (const other of nearby) {
        if (other.id === carrier.id || other.species !== carrier.species || other.sick) continue;
        if (this.deadAnimals.has(other.id)) continue;
        if (this.rng.chance(1 - Math.exp(-1.45 * dtDays))) {
          other.sick = true;
          other.infection = 0;
          this.pushEffect('warning', other.x, other.y - 12, 1, '#b298ff');
        }
      }
    }
  }

  private triggerFire(): ActionResult {
    const candidates = this.plants.filter(
      (plant) => !this.deadPlants.has(plant.id) && (this.moisture[this.world.cellIndexAt(plant.x, plant.y)] ?? 0) < 0.75,
    );
    if (candidates.length < 6) {
      return { ok: false, message: 'There is not enough dry vegetation to carry a fire.' };
    }
    const seedPlant = this.rng.pick(candidates);
    const ix = clamp(Math.floor(seedPlant.x / CELL_SIZE), 0, this.world.cols - 1);
    const iy = clamp(Math.floor(seedPlant.y / CELL_SIZE), 0, this.world.rows - 1);
    const fireCells: FireCell[] = [];
    const add = (fx: number, fy: number, intensity: number): void => {
      const cx = clamp(fx, 0, this.world.cols - 1);
      const cy = clamp(fy, 0, this.world.rows - 1);
      if (fireCells.some((cell) => cell.ix === cx && cell.iy === cy)) return;
      fireCells.push({ ix: cx, iy: cy, intensity });
    };
    add(ix, iy, 1);
    add(ix + 1, iy, 0.8);
    add(ix, iy + 1, 0.7);
    add(ix - 1, iy, 0.65);
    add(ix, iy - 1, 0.55);
    for (const cell of fireCells) {
      const index = cell.iy * this.world.cols + cell.ix;
      this.scorch[index] = Math.max(this.scorch[index] ?? 0, 0.34);
    }
    this.disaster = {
      type: 'fire',
      species: null,
      remaining: BALANCE.fireDuration,
      elapsed: 0,
      startX: seedPlant.x,
      startY: seedPlant.y,
      fireCells,
      radius: 0,
      severity: 1,
    };
    this.addEvent('disaster', 'A wildfire ignites. Wind and dry grass decide where it travels next.');
    this.pushEffect('warning', seedPlant.x, seedPlant.y, 3.5, '#ff8a4c');
    return { ok: true, message: 'A wildfire catches in the dry meadow.', x: seedPlant.x, y: seedPlant.y };
  }

  private updateFire(dt: number): void {
    if (this.disaster?.type !== 'fire') return;
    this.fireAccumulator += dt;
    if (this.fireAccumulator < FIRE_STEP) return;
    const step = this.fireAccumulator;
    this.fireAccumulator = 0;
    const dtDays = step / TIME.daySeconds;
    const rain = this.weather === 'rain';
    const active = this.disaster.fireCells;
    this.disaster.elapsed += dtDays;
    this.disaster.remaining = Math.max(0, this.disaster.remaining - dtDays * (rain ? 2.4 : 1));
    const nextCells: FireCell[] = [];
    const claimed = new Set<number>();
    for (const cell of active) claimed.add(cell.iy * this.world.cols + cell.ix);
    const cellCount = active.length;

    for (let i = 0; i < cellCount; i += 1) {
      const fire = active[i];
      if (!fire) continue;
      const cellIndex = fire.iy * this.world.cols + fire.ix;
      const centerX = fire.ix * this.world.cellSize + this.world.cellSize / 2;
      const centerY = fire.iy * this.world.cellSize + this.world.cellSize / 2;
      let intensity = fire.intensity - (0.34 / BALANCE.fireDuration) * dtDays;
      if (rain) intensity -= 1.25 * step;
      if (intensity <= 0.03) {
        this.scorch[cellIndex] = Math.max(this.scorch[cellIndex] ?? 0, 0.9);
        this.litter[cellIndex] = Math.max(0, (this.litter[cellIndex] ?? 0) - 0.2);
        this.fertility[cellIndex] = clamp((this.fertility[cellIndex] ?? 0.5) + 0.035, 0.08, 1);
        continue;
      }
      this.scorch[cellIndex] = Math.min(1, Math.max(0.42, this.scorch[cellIndex] ?? 0) + step * 0.6);
      this.litter[cellIndex] = 0;

      const nearbyPlants = this.plantGrid.query(centerX, centerY, 19, this.queryPlants);
      for (const plant of nearbyPlants) {
        if (this.deadPlants.has(plant.id)) continue;
        const plantDamage = plant.species === 'tree' ? 0.9 : 1.65;
        plant.health -= plantDamage * step * (0.6 + intensity * 0.4);
        plant.size = Math.max(0, plant.size - (plant.species === 'tree' ? 0.12 : 0.24) * step);
        if (plant.health <= 0 || plant.size <= 0.02) this.markPlantDead(plant);
      }
      const nearbyAnimals = this.animalGrid.query(centerX, centerY, 22, this.queryAnimals);
      for (const animal of nearbyAnimals) {
        if (this.deadAnimals.has(animal.id)) continue;
        animal.health -= 0.8 * step * (0.7 + intensity * 0.3);
        animal.energy = Math.max(0, animal.energy - 0.06 * dtDays);
        this.wound(animal, 0.2 * step, 0);
        if (animal.health <= 0) {
          this.killAnimal(animal, 'fire');
          continue;
        }
        if (animal.state !== 'flee' && this.rng.chance(0.35)) {
          animal.state = 'flee';
          animal.targetId = null;
          animal.targetType = null;
          animal.wanderAngle = Math.atan2(animal.y - centerY, animal.x - centerX) + this.rng.range(-0.4, 0.4);
          animal.decisionTimer = this.rng.range(0.2, 0.5);
        }
      }

      if (this.disaster && this.disaster.remaining > 0 && !rain && fire.intensity > 0.2 && nextCells.length < 220) {
        const moisture = this.moisture[cellIndex] ?? 0.5;
        const biome = this.world.biomeIdAt(centerX, centerY);
        const flammability = BIOMES[biome].flammability;
        let spreadChance =
          (0.05 + (1 - moisture) * 0.085) *
          flammability *
          (0.65 + this.wind.strength * WIND.fireStrengthBias) *
          (this.weather === 'wind' ? 1.3 : 1);
        if (this.rng.chance(spreadChance)) {
          const directions = [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
            [1, 1],
            [-1, 1],
            [1, -1],
            [-1, -1],
          ] as const;
          let dir: readonly [number, number];
          if (this.wind.strength > 0.25 && this.rng.chance(0.72)) {
            const windAngle = this.wind.angle + this.rng.range(-0.6, 0.6);
            dir = [Math.round(Math.cos(windAngle)), Math.round(Math.sin(windAngle))];
            if (dir[0] === 0 && dir[1] === 0) dir = this.rng.pick(directions);
          } else {
            dir = this.rng.pick(directions);
          }
          const distanceCells = this.rng.int(1, 2);
          const nx = fire.ix + dir[0] * distanceCells;
          const ny = fire.iy + dir[1] * distanceCells;
          if (nx >= 0 && ny >= 0 && nx < this.world.cols && ny < this.world.rows) {
            const targetIndex = ny * this.world.cols + nx;
            const targetX = nx * this.world.cellSize + this.world.cellSize / 2;
            const targetY = ny * this.world.cellSize + this.world.cellSize / 2;
            const targetPlants = this.plantGrid.query(targetX, targetY, 17, this.queryPlants);
            const hasFuel = targetPlants.some((plant) => !this.deadPlants.has(plant.id));
            const climb = (this.world.terrainHeight[targetIndex] ?? 0) > (this.world.terrainHeight[cellIndex] ?? 0);
            if (hasFuel && this.world.land[targetIndex] === 1 && !claimed.has(targetIndex)) {
              claimed.add(targetIndex);
              nextCells.push({ ix: nx, iy: ny, intensity: this.rng.range(0.6, 0.95) * (climb ? 1.08 : 1) });
            }
          }
        }
      }

      nextCells.push({ ix: fire.ix, iy: fire.iy, intensity });
    }

    this.disaster.fireCells = nextCells;
    if (nextCells.length === 0) {
      this.endDisaster();
    }
  }

  private triggerLandslide(): ActionResult {
    // Pick a slope that actually carries soil and life, not an empty rock face.
    let best: { x: number; y: number; slope: number } | null = null;
    let bestScore = -Infinity;
    for (let attempt = 0; attempt < 160; attempt += 1) {
      const x = this.rng.range(240, this.world.width - 240);
      const y = this.rng.range(200, this.world.height - 200);
      if (!this.world.isWalkable(x, y)) continue;
      const slope = this.world.slopeAt(x, y);
      if (slope < 0.02) continue;
      const plantsNear = this.plantGrid.query(x, y, 190, this.queryPlants).length;
      const animalsNear = this.animalGrid.query(x, y, 190, this.queryAnimals).length;
      const score = slope * 55 + animalsNear * 12 + plantsNear * 0.35;
      if (score > bestScore) {
        bestScore = score;
        best = { x, y, slope };
      }
    }
    if (!best) {
      const fallback = this.world.randomLandPoint(this.rng);
      if (!fallback) return { ok: false, message: 'The island has no slope that can give way.' };
      best = { x: fallback.x, y: fallback.y, slope: this.world.slopeAt(fallback.x, fallback.y) };
    }
    if (best.slope < 0.02) {
      return { ok: false, message: 'No steep ground remains — a landslide needs a slope to start from.' };
    }
    const radius = 170 + Math.min(90, best.slope * 1400);
    this.applyLandslide(best.x, best.y, radius);
    this.disaster = {
      type: 'landslide',
      species: null,
      remaining: BALANCE.landslideDuration,
      elapsed: 0,
      startX: best.x,
      startY: best.y,
      fireCells: [],
      radius,
      severity: clamp(best.slope * 8, 0.5, 1),
    };
    this.addEvent('disaster', 'A slope gives way. Rock and soil roar down the mountainside.');
    this.pushEffect('warning', best.x, best.y, 3.4, '#c9b18a');
    return { ok: true, message: 'A landslide tears down the slope.', x: best.x, y: best.y };
  }

  private applyLandslide(x: number, y: number, radius: number): void {
    const radiusSq = radius * radius;
    for (const plant of this.plants) {
      if (this.deadPlants.has(plant.id)) continue;
      if (distanceSq(x, y, plant.x, plant.y) > radiusSq) continue;
      plant.health -= 0.8 + plant.size * 0.25;
      plant.size = Math.max(0, plant.size - 0.4);
      if (plant.health <= 0 || plant.size <= 0.02) this.markPlantDead(plant);
    }
    for (const animal of this.animals) {
      if (this.deadAnimals.has(animal.id)) continue;
      const d = distance(x, y, animal.x, animal.y);
      if (d > radius) continue;
      const force = 1 - d / radius;
      this.wound(animal, 0.35 + force * 0.55, 0);
      animal.health -= force * 0.45;
      if (animal.health <= 0) {
        this.killAnimal(animal, 'landslide');
        continue;
      }
      animal.state = 'flee';
      animal.wanderAngle = Math.atan2(animal.y - y, animal.x - x);
      animal.decisionTimer = this.rng.range(0.4, 0.9);
    }
    for (let iy = 0; iy < this.world.rows; iy += 1) {
      for (let ix = 0; ix < this.world.cols; ix += 1) {
        const cx = ix * this.world.cellSize + this.world.cellSize / 2;
        const cy = iy * this.world.cellSize + this.world.cellSize / 2;
        const d = distance(x, y, cx, cy);
        if (d > radius * 1.15) continue;
        const index = iy * this.world.cols + ix;
        if (this.world.land[index] !== 1 || this.world.water[index] === 1) continue;
        const force = 1 - d / (radius * 1.15);
        this.scar[index] = clamp((this.scar[index] ?? 0) + force * this.rng.range(0.35, 0.8), 0, 1);
        this.fertility[index] = clamp((this.fertility[index] ?? 0.5) - force * 0.07, 0.08, 1);
        this.litter[index] = Math.max(0, (this.litter[index] ?? 0) - force * 0.08);
      }
    }
    this.pushEffect('disaster', x, y, 2.2, '#c9b18a');
  }

  private triggerEarthquake(): ActionResult {
    const center = {
      x: this.rng.range(this.world.width * 0.34, this.world.width * 0.66),
      y: this.rng.range(this.world.height * 0.34, this.world.height * 0.66),
    };
    const radius = 380;
    this.applyEarthquake(center.x, center.y, radius);
    this.disaster = {
      type: 'earthquake',
      species: null,
      remaining: BALANCE.earthquakeDuration,
      elapsed: 0,
      startX: center.x,
      startY: center.y,
      fireCells: [],
      radius,
      severity: 1,
    };
    this.addEvent('disaster', 'The ground bucks and cracks. Dust rises across the island.');
    this.pushEffect('warning', center.x, center.y, 3.4, '#d8c8a8');
    return { ok: true, message: 'An earthquake shakes the island.', x: center.x, y: center.y };
  }

  private applyEarthquake(x: number, y: number, radius: number): void {
    const radiusSq = radius * radius;
    for (const plant of this.plants) {
      if (this.deadPlants.has(plant.id)) continue;
      if (distanceSq(x, y, plant.x, plant.y) > radiusSq) continue;
      if (this.rng.chance(0.55)) {
        plant.health = 0;
        this.markPlantDead(plant);
      } else {
        plant.health -= 0.3;
        plant.size = Math.max(0, plant.size - 0.12);
      }
    }
    for (const animal of this.animals) {
      if (this.deadAnimals.has(animal.id)) continue;
      const d = distance(x, y, animal.x, animal.y);
      if (d > radius) continue;
      const force = 1 - d / radius;
      if (this.rng.chance(0.22 + force * 0.25)) {
        animal.health -= 0.5 + force * 0.5;
        this.wound(animal, 0.3 + force * 0.5, 0);
        if (animal.health <= 0) {
          this.killAnimal(animal, 'earthquake');
          continue;
        }
      }
      animal.state = 'flee';
      animal.wanderAngle = this.rng.range(0, Math.PI * 2);
      animal.decisionTimer = this.rng.range(0.3, 0.8);
    }
    for (let iy = 0; iy < this.world.rows; iy += 1) {
      for (let ix = 0; ix < this.world.cols; ix += 1) {
        const cx = ix * this.world.cellSize + this.world.cellSize / 2;
        const cy = iy * this.world.cellSize + this.world.cellSize / 2;
        const d = distance(x, y, cx, cy);
        if (d > radius) continue;
        const index = iy * this.world.cols + ix;
        if (this.world.land[index] !== 1 || this.world.water[index] === 1) continue;
        if (this.rng.chance(0.18)) {
          this.scar[index] = clamp((this.scar[index] ?? 0) + this.rng.range(0.2, 0.55), 0, 1);
          this.fertility[index] = clamp((this.fertility[index] ?? 0.5) + this.rng.range(-0.06, 0.05), 0.08, 1);
        }
      }
    }
    this.pushEffect('disaster', x, y, 2, '#d8c8a8');
  }

  private updateDisasterClock(dt: number): void {
    const disaster = this.disaster;
    if (!disaster) return;
    const dtDays = dt / TIME.daySeconds;
    if (disaster.type === 'fire') return;
    disaster.elapsed += dtDays;
    disaster.remaining = Math.max(0, disaster.remaining - dtDays);
    if (disaster.type === 'drought' && this.weather === 'rain') {
      disaster.remaining = Math.max(0, disaster.remaining - dtDays * 0.8);
    }
    if (disaster.remaining <= 0) {
      if (disaster.type === 'disease') {
        for (const animal of this.animals) {
          animal.sick = false;
          animal.infection = 0;
        }
      }
      this.endDisaster();
    }
  }

  private endDisaster(): void {
    const disaster = this.disaster;
    if (!disaster) return;
    this.disaster = null;
    if (disaster.type === 'fire') {
      this.addEvent('disaster', 'The wildfire burns itself out, leaving a scar of ash and new ground.');
      this.pushEffect('warning', disaster.startX, disaster.startY, 3, '#b8b2a4');
    } else if (disaster.type === 'drought') {
      this.addEvent('disaster', 'The drought breaks. Quiet rain-fed resilience returns to the soil.');
      for (let i = 0; i < this.moisture.length; i += 1) {
        this.moisture[i] = Math.min(1, (this.moisture[i] ?? 0) + 0.08);
      }
    } else if (disaster.type === 'flood') {
      this.addEvent('disaster', 'The floodwaters recede, leaving rich silt across the lowlands.');
      for (let i = 0; i < this.fertility.length; i += 1) {
        if ((this.world.elevation[i] ?? 1) < 0.32) {
          this.fertility[i] = Math.min(1, (this.fertility[i] ?? 0) + 0.12);
        }
      }
    } else if (disaster.type === 'disease') {
      for (const animal of this.animals) {
        animal.sick = false;
        animal.infection = 0;
      }
      this.addEvent('disaster', 'The sickness fades from the island. The herds grow wary but alive.');
    } else if (disaster.type === 'heat') {
      this.addEvent('disaster', 'The heatwave breaks. Cooler air moves in from the sea.');
      this.pushEffect('recovery', disaster.startX, disaster.startY, 2.5, '#9fd8ff');
      for (let i = 0; i < this.moisture.length; i += 1) {
        if ((this.world.water[i] ?? 1) !== 1) this.moisture[i] = Math.min(1, (this.moisture[i] ?? 0) + 0.035);
      }
    } else if (disaster.type === 'cold') {
      this.addEvent('disaster', 'The cold snap loosens. Sun-warmed ground steams gently.');
      this.pushEffect('recovery', disaster.startX, disaster.startY, 2.5, '#ffd9a0');
    } else if (disaster.type === 'landslide') {
      this.addEvent('disaster', 'The slope settles. Fresh scar ground will take seasons to heal.');
    } else if (disaster.type === 'earthquake') {
      this.addEvent('disaster', 'The tremors stop. Cracks slowly close under rain and roots.');
    }
  }

  // ── Seeding, history, cleanup ────────────────────────────────────

  private seedIsland(): void {
    this.seedClusteredPlants('grass', BALANCE.initial.grass, 14, 190, 10);
    this.seedClusteredPlants('bush', BALANCE.initial.bush, 9, 220, 7);
    this.seedClusteredPlants('tree', BALANCE.initial.tree, 8, 240, 5);
    this.seedClusteredPlants('mushroom', BALANCE.initial.mushroom, 8, 120, 6);
    this.seedAnimalGroup('rabbit', BALANCE.initial.rabbit, 5);
    this.seedAnimalGroup('deer', BALANCE.initial.deer, 3);
    this.seedAnimalGroup('elephant', BALANCE.initial.elephant, 2);
    this.seedAnimalGroup('wolf', BALANCE.initial.wolf, 1);
    this.seedAnimalGroup('tiger', BALANCE.initial.tiger, 1);
    this.seedAnimalGroup('bear', BALANCE.initial.bear, 1);
    this.seedAnimalGroup('snake', BALANCE.initial.snake, 1);
    this.seedAnimalGroup('crocodile', BALANCE.initial.crocodile, 1);
    this.seedAnimalGroup('seedbird', BALANCE.initial.seedbird, 2);
    this.seedAnimalGroup('hawk', BALANCE.initial.hawk, 1);
    this.totals = makeTotals();
    this.events = [];
    this.nextEventId = 1;
    this.lastEventAt = {};
  }

  private seedClusteredPlants(
    species: PlantSpecies,
    total: number,
    clusters: number,
    spread: number,
    clusterSize: number,
  ): void {
    const cfg = PLANT_CONFIG[species];
    let created = 0;
    let attempts = 0;
    while (created < total && attempts < clusters * 16 && this.plants.length < BALANCE.maxPlants) {
      attempts += 1;
      const center = this.world.randomPointInBiomes(this.rng, cfg.habitats, (x, y) => {
        const cell = this.world.cellIndexAt(x, y);
        const moisture = this.moisture[cell] ?? 0;
        if (species === 'bush') return moisture > 0.46;
        if (species === 'tree') return moisture > 0.44;
        if (species === 'mushroom') return moisture > 0.34;
        return true;
      });
      if (!center) continue;
      const count = Math.min(total - created, this.rng.int(Math.max(2, clusterSize - 4), clusterSize + 7));
      for (let i = 0; i < count; i += 1) {
        const angle = this.rng.range(0, Math.PI * 2);
        const radius = this.rng.range(12, spread);
        const x = center.x + Math.cos(angle) * radius;
        const y = center.y + Math.sin(angle) * radius;
        if (!this.world.isPlantableAt(x, y)) continue;
        if (!cfg.habitats.includes(this.world.biomeIdAt(x, y))) continue;
        this.createPlant(species, x, y, this.rng.range(0.35, 0.95), true);
        if (species === 'mushroom') this.addLitter(x, y, 0.2);
        created += 1;
      }
    }
    while (created < total && this.plants.length < BALANCE.maxPlants) {
      const point = this.world.randomPointInBiomes(this.rng, cfg.habitats);
      if (!point) break;
      this.createPlant(species, point.x, point.y, this.rng.range(0.35, 0.95), true);
      if (species === 'mushroom') this.addLitter(point.x, point.y, 0.2);
      created += 1;
    }
  }

  private seedAnimalGroup(species: AnimalSpecies, total: number, groups: number): void {
    const cfg = ANIMAL_CONFIG[species];
    const groupSize = Math.ceil(total / groups);
    let created = 0;
    for (let group = 0; group < groups && created < total; group += 1) {
      const center =
        species === 'crocodile'
          ? this.world.randomPointNearWater(this.rng, 110) ?? this.world.randomLandPoint(this.rng)
          : this.world.randomPointInBiomes(this.rng, cfg.habitats);
      if (!center) continue;
      const packId = cfg.groupSize > 1 ? this.newPackId() : this.newPackId();
      const count = Math.min(groupSize, total - created);
      for (let i = 0; i < count; i += 1) {
        let x = center.x + this.rng.range(-135, 135);
        let y = center.y + this.rng.range(-110, 110);
        if (!this.world.isWalkableFor(x, y, cfg.flight, cfg.swim)) {
          x = center.x;
          y = center.y;
        }
        const age = this.rng.range(cfg.matureAge * 0.35, Math.min(cfg.lifespanMax * 0.42, cfg.lifespanMax - 4));
        const animal = this.createAnimal(species, x, y, age);
        animal.lifespan = Math.max(animal.lifespan, age + 4);
        animal.energy = this.rng.range(0.72, 0.95);
        animal.health = this.rng.range(0.88, 1);
        animal.packId = packId;
        animal.homeX = center.x;
        animal.homeY = center.y;
        this.animals.push(animal);
        this.animalById.set(animal.id, animal);
        if (cfg.buildsNest && this.rng.chance(0.45)) this.buildNest(animal, cfg);
        created += 1;
      }
    }
  }

  private sampleHistory(): void {
    const day = this.dayFloat;
    if (day < this.nextSampleDay) return;
    this.recordHistory();
    while (this.nextSampleDay <= day) this.nextSampleDay += HISTORY_STEP;
  }

  private recordHistory(): void {
    const counts = this.getSpeciesCounts();
    const calendar = this.getCalendar();
    this.history.push({
      day: calendar.dayNumber,
      time: this.dayFloat,
      ...historyCounts(),
      ...counts,
    });
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
  }

  private addEvent(kind: EventKind, message: string): void {
    const previousAt = this.lastEventAt[kind];
    const quietWindow =
      kind === 'birth' || kind === 'hunt'
        ? 9
        : kind === 'death'
          ? 4
          : kind === 'ecology'
            ? 12
            : kind === 'nature'
              ? 20
              : 0;
    if (quietWindow > 0 && previousAt !== undefined && this.time - previousAt < quietWindow) return;
    this.lastEventAt[kind] = this.time;
    const calendar = this.getCalendar();
    this.events.push({
      id: this.nextEventId++,
      day: calendar.dayNumber,
      time: this.dayFloat,
      kind,
      message,
    });
    if (this.events.length > EVENT_LIMIT) this.events.shift();
  }

  private rebuildSpatialIndexes(): void {
    this.plantGrid.clear();
    for (const plant of this.plants) {
      if (!this.deadPlants.has(plant.id)) this.plantGrid.insert(plant);
    }
    this.rebuildAnimalGrid();
  }

  private rebuildAnimalGrid(): void {
    this.animalGrid.clear();
    for (const animal of this.animals) {
      if (!this.deadAnimals.has(animal.id)) this.animalGrid.insert(animal);
    }
  }

  private cleanupDead(): void {
    if (this.deadPlants.size > 0) {
      this.plants = this.plants.filter((plant) => {
        if (this.deadPlants.has(plant.id)) {
          this.plantById.delete(plant.id);
          return false;
        }
        return true;
      });
      this.deadPlants.clear();
    }
    if (this.deadAnimals.size > 0) {
      this.animals = this.animals.filter((animal) => {
        if (this.deadAnimals.has(animal.id)) {
          this.animalById.delete(animal.id);
          this.trails.delete(animal.id);
          return false;
        }
        return true;
      });
      this.deadAnimals.clear();
    }
  }

  private snapPlacement(species: SpeciesId, x: number, y: number): { x: number; y: number } | null {
    const valid = (px: number, py: number): boolean => {
      if (isPlantSpecies(species)) return this.world.isPlantableAt(px, py);
      const cfg = ANIMAL_CONFIG[species];
      return this.world.isWalkableFor(px, py, cfg.flight, cfg.swim);
    };
    if (valid(x, y)) return { x, y };
    for (let radius = 14; radius <= 52; radius += 13) {
      for (let i = 0; i < 12; i += 1) {
        const angle = (i / 12) * Math.PI * 2;
        const px = x + Math.cos(angle) * radius;
        const py = y + Math.sin(angle) * radius;
        if (valid(px, py)) return { x: px, y: py };
      }
    }
    return null;
  }

  private easeInOut(t: number): number {
    const clamped = clamp(t, 0, 1);
    return clamped * clamped * (3 - 2 * clamped);
  }

  getSpeciesSummary(): Array<{ id: SpeciesId; count: number; label: string; color: string }> {
    const counts = this.getSpeciesCounts();
    return SPECIES_ORDER.map((id) => ({
      id,
      count: counts[id],
      label: isPlantSpecies(id) ? PLANT_CONFIG[id].label : ANIMAL_CONFIG[id].label,
      color: isPlantSpecies(id) ? PLANT_CONFIG[id].color : ANIMAL_CONFIG[id].color,
    }));
  }

  getEmptyDeathTally(): DeathTally {
    return emptyDeathTally();
  }

  // ── Restore ───────────────────────────────────────────────────────

  restore(data: SavedGame): boolean {
    try {
      if (!data || (data.version !== 1 && data.version !== 2)) return false;
      const cellCount = this.world.cols * this.world.rows;
      if (
        !Array.isArray(data.plants) ||
        !Array.isArray(data.animals) ||
        !Array.isArray(data.moisture) ||
        !Array.isArray(data.fertility) ||
        !Array.isArray(data.scorch) ||
        data.moisture.length !== cellCount ||
        data.fertility.length !== cellCount ||
        data.scorch.length !== cellCount
      ) {
        return false;
      }
      const v2 = data.version === 2 ? (data as SavedGameV2) : null;

      const plants: Plant[] = [];
      const plantIds = new Set<number>();
      for (const raw of data.plants) {
        if (!raw || !isPlantSpecies(raw.species) || !safeFinite(raw.x) || !safeFinite(raw.y)) continue;
        if (!this.world.isPlantableAt(raw.x, raw.y)) continue;
        if (!safeFinite(raw.id) || plantIds.has(raw.id)) continue;
        const cfg = PLANT_CONFIG[raw.species];
        plantIds.add(raw.id);
        plants.push({
          id: Math.floor(raw.id),
          species: raw.species,
          x: clamp(raw.x, 0, this.world.width),
          y: clamp(raw.y, 0, this.world.height),
          age: Math.max(0, safeNumber(raw.age, 0)),
          size: clamp(safeNumber(raw.size, 0.5), 0.02, cfg.maxSize),
          health: clamp(safeNumber(raw.health, 1), 0, 1),
          cooldown: Math.max(0, safeNumber(raw.cooldown, 0.2)),
          variant: clamp(safeNumber(raw.variant, 0.5), 0, 1),
          sway: clamp(safeNumber(raw.sway, 0), 0, Math.PI * 2),
        });
      }

      const animals: Animal[] = [];
      const animalIds = new Set<number>();
      let packSeq = Math.max(1, Math.floor(safeNumber(v2?.nextPackId, 1)));
      for (const raw of data.animals) {
        if (!raw || !isAnimalSpecies(raw.species) || !safeFinite(raw.x) || !safeFinite(raw.y)) continue;
        if (!safeFinite(raw.id) || animalIds.has(raw.id)) continue;
        const cfg = ANIMAL_CONFIG[raw.species];
        let x = clamp(raw.x, 0, this.world.width);
        let y = clamp(raw.y, 0, this.world.height);
        if (!this.world.isWalkableFor(x, y, cfg.flight, cfg.swim)) {
          const snapped = this.snapAnimalPosition(x, y, cfg);
          if (!snapped) continue;
          x = snapped.x;
          y = snapped.y;
        }
        animalIds.add(raw.id);
        const memory = this.normalizeMemory(raw.memory);
        const rawPack = Math.floor(safeNumber(raw.packId, 0));
        animals.push({
          id: Math.floor(raw.id),
          species: raw.species,
          x,
          y,
          age: Math.max(0, safeNumber(raw.age, 1)),
          lifespan: Math.max(3, safeNumber(raw.lifespan, cfg.lifespanMax)),
          energy: clamp(safeNumber(raw.energy, 0.7), 0, 1),
          health: clamp(safeNumber(raw.health, 1), 0, 1),
          state: 'wander',
          targetId: null,
          targetType: null,
          wanderAngle: safeNumber(raw.wanderAngle, 0),
          decisionTimer: safeNumber(raw.decisionTimer, 1),
          attackTimer: 0,
          movementPhase: safeNumber(raw.movementPhase, 0),
          facing: raw.facing === -1 ? -1 : 1,
          reproCooldown: Math.max(0, safeNumber(raw.reproCooldown, 0.3)),
          gestation: Math.max(0, safeNumber(raw.gestation, 0)),
          sick: Boolean(raw.sick),
          infection: Math.max(0, safeNumber(raw.infection, 0)),
          variant: clamp(safeNumber(raw.variant, 0.5), 0, 1),
          lastMeal: Math.max(0, safeNumber(raw.lastMeal, 0)),
          injury: clamp(safeNumber(raw.injury, 0), 0, 0.97),
          venom: clamp(safeNumber(raw.venom, 0), 0, 1),
          injuryTimer: Math.max(0, safeNumber(raw.injuryTimer, 0)),
          memory,
          packId: rawPack > 0 ? rawPack : 0,
          nestX: safeFinite(raw.nestX) ? clamp(raw.nestX as number, 0, this.world.width) : null,
          nestY: safeFinite(raw.nestY) ? clamp(raw.nestY as number, 0, this.world.height) : null,
          homeX: clamp(safeNumber(raw.homeX, x), 0, this.world.width),
          homeY: clamp(safeNumber(raw.homeY, y), 0, this.world.height),
          sleepTimer: Math.max(0, safeNumber(raw.sleepTimer, 0)),
          restTimer: 0,
          ambushTimer: 0,
          goalX: null,
          goalY: null,
          goalKind: null,
          woundedAge: Math.max(0, safeNumber(raw.woundedAge, 0)),
        });
      }
      // Group unassigned animals of the same species into packs/herds by proximity.
      for (const animal of animals) {
        if (animal.packId > 0) continue;
        const cfg = ANIMAL_CONFIG[animal.species];
        let assigned = 0;
        if (cfg.groupSize > 1) {
          for (const other of animals) {
            if (other.id === animal.id || other.species !== animal.species || other.packId <= 0) continue;
            if (distanceSq(animal.x, animal.y, other.x, other.y) < 260 * 260) {
              animal.packId = other.packId;
              assigned = 1;
              break;
            }
          }
        }
        if (assigned === 0) animal.packId = packSeq++;
      }

      let disaster: DisasterState | null = null;
      if (data.disaster && DISASTER_TYPES.includes(data.disaster.type)) {
        const fireCells: FireCell[] = Array.isArray(data.disaster.fireCells)
          ? data.disaster.fireCells
              .filter(
                (cell): cell is FireCell =>
                  Boolean(cell) && safeFinite(cell.ix) && safeFinite(cell.iy) && safeFinite(cell.intensity),
              )
              .map((cell) => ({
                ix: clamp(Math.floor(cell.ix), 0, this.world.cols - 1),
                iy: clamp(Math.floor(cell.iy), 0, this.world.rows - 1),
                intensity: clamp(cell.intensity, 0.05, 1.5),
              }))
          : [];
        disaster = {
          type: data.disaster.type,
          species: data.disaster.species && isAnimalSpecies(data.disaster.species) ? data.disaster.species : null,
          remaining: Math.max(0, safeNumber(data.disaster.remaining, 0.5)),
          elapsed: Math.max(0, safeNumber(data.disaster.elapsed, 0)),
          startX: safeNumber(data.disaster.startX, this.world.width / 2),
          startY: safeNumber(data.disaster.startY, this.world.height / 2),
          fireCells,
          radius: Math.max(0, safeNumber(data.disaster.radius, 0)),
          severity: clamp(safeNumber(data.disaster.severity, 1), 0, 1),
        };
      }

      const rawTotals = data.totals;
      const totals = makeTotals();
      if (rawTotals) {
        totals.births = Math.max(0, Math.floor(safeNumber(rawTotals.births, 0)));
        totals.deaths = Math.max(0, Math.floor(safeNumber(rawTotals.deaths, 0)));
        totals.predation = Math.max(0, Math.floor(safeNumber(rawTotals.predation, 0)));
        totals.plantDeaths = Math.max(0, Math.floor(safeNumber(rawTotals.plantDeaths, 0)));
        totals.plantBirths = Math.max(0, Math.floor(safeNumber(rawTotals.plantBirths, 0)));
        const deathsBy = (rawTotals.deathsBy ?? {}) as Partial<DeathTally>;
        for (const key of DEATH_KEYS) {
          totals.deathsBy[key] = Math.max(0, Math.floor(safeNumber(deathsBy[key], 0)));
        }
        const birthsBy = (rawTotals.birthsBy ?? {}) as Partial<Record<AnimalSpecies, number>>;
        for (const species of ANIMAL_SPECIES) {
          totals.birthsBy[species] = Math.max(0, Math.floor(safeNumber(birthsBy[species], 0)));
        }
      }

      const history = Array.isArray(data.history)
        ? data.history
            .filter((point) => point && safeFinite(point.time))
            .slice(-HISTORY_LIMIT)
            .map((point) => {
              const counts = historyCounts();
              for (const key of Object.keys(counts) as Array<keyof typeof counts>) {
                counts[key] = Math.max(0, Math.floor(safeNumber(point[key], 0)));
              }
              return {
                day: Math.max(1, Math.floor(safeNumber(point.day, 1))),
                time: Math.max(0, safeNumber(point.time, 0)),
                ...counts,
              };
            })
        : [];
      const events = Array.isArray(data.events)
        ? data.events
            .filter((event) => event && typeof event.message === 'string')
            .slice(-EVENT_LIMIT)
            .map((event) => ({
              id: Math.max(1, Math.floor(safeNumber(event.id, 1))),
              day: Math.max(1, Math.floor(safeNumber(event.day, 1))),
              time: Math.max(0, safeNumber(event.time, 0)),
              kind: (EVENT_KINDS.includes(event.kind) ? event.kind : 'nature') as EventKind,
              message: event.message.slice(0, 260),
            }))
        : [];

      // Validation passed — commit the restored state.
      this.plants = plants;
      this.animals = animals;
      this.plantById = new Map(plants.map((plant) => [plant.id, plant]));
      this.animalById = new Map(animals.map((animal) => [animal.id, animal]));
      this.deadPlants.clear();
      this.deadAnimals.clear();
      this.trails.clear();
      this.time = Math.max(0, safeNumber(data.time, this.time));
      this.weather = (WEATHERS.includes(data.weather) ? data.weather : 'clear') as Weather;
      this.speed = data.speed === 2 || data.speed === 4 || data.speed === 8 ? data.speed : 1;
      this.paused = Boolean(data.paused);
      this.nextId = Math.max(
        1,
        Math.floor(safeNumber(data.nextId, 1)),
        ...plants.map((plant) => plant.id + 1),
        ...animals.map((animal) => animal.id + 1),
      );
      this.nextEventId = Math.max(1, Math.floor(safeNumber(data.nextEventId, 1)));
      this.nextPackId = Math.max(packSeq, ...animals.map((animal) => animal.packId + 1), 1);
      this.totals = totals;
      this.history = history;
      this.events = events;
      this.disaster = disaster;
      this.moisture = Float32Array.from(data.moisture, (value) => clamp(safeNumber(value, 0.4), 0, 1));
      this.fertility = Float32Array.from(data.fertility, (value) => clamp(safeNumber(value, 0.5), 0, 1));
      this.scorch = Float32Array.from(data.scorch, (value) => clamp(safeNumber(value, 0), 0, 1));
      this.litter = v2 && Array.isArray(v2.litter) && v2.litter.length === cellCount
        ? Float32Array.from(v2.litter, (value) => clamp(safeNumber(value, 0), 0, 1.5))
        : new Float32Array(cellCount);
      this.scar = v2 && Array.isArray(v2.scar) && v2.scar.length === cellCount
        ? Float32Array.from(v2.scar, (value) => clamp(safeNumber(value, 0), 0, 1))
        : new Float32Array(cellCount);
      this.wind = v2
        ? normalizeWind({ angle: v2.windAngle, strength: v2.windStrength })
        : { angle: 0.6, strength: 0.3 };
      this.nextSampleDay = Math.max(
        this.dayFloat,
        safeNumber(data.nextSampleDay, this.dayFloat + HISTORY_STEP),
      );
      this.rng.state = Math.floor(safeNumber(data.rngState, this.seed));
      this.lastAutosavedAt = safeNumber(data.savedAt, Date.now());
      this.accumulator = 0;
      this.envAccumulator = 0;
      this.fireAccumulator = 0;
      this.diseaseAccumulator = 0;
      this.scentAccumulator = 0;
      this.trailAccumulator = 0;
      this.effects = [];
      this.rebuildSpatialIndexes();
      this.updateEnvironmentSnapshot();
      this.rebuildScent();
      if (this.history.length === 0) this.recordHistory();
      return true;
    } catch {
      return false;
    }
  }

  private normalizeMemory(raw: unknown): MemoryEntry[] {
    if (!Array.isArray(raw)) return [];
    const entries: MemoryEntry[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Partial<MemoryEntry>;
      if (!safeFinite(entry.x) || !safeFinite(entry.y)) continue;
      if (entry.kind !== 'food' && entry.kind !== 'prey' && entry.kind !== 'nest') continue;
      entries.push({
        x: clamp(entry.x as number, 0, this.world.width),
        y: clamp(entry.y as number, 0, this.world.height),
        kind: entry.kind,
        strength: clamp(safeNumber(entry.strength, 0.5), 0, 1),
        age: Math.max(0, safeNumber(entry.age, 0)),
      });
      if (entries.length >= MEMORY_LIMIT) break;
    }
    return entries;
  }

  private snapAnimalPosition(
    x: number,
    y: number,
    cfg: AnimalConfig,
  ): { x: number; y: number } | null {
    for (let radius = 20; radius <= 160; radius += 20) {
      for (let i = 0; i < 12; i += 1) {
        const angle = (i / 12) * Math.PI * 2 + radius * 0.1;
        const px = clamp(x + Math.cos(angle) * radius, 4, this.world.width - 4);
        const py = clamp(y + Math.sin(angle) * radius, 4, this.world.height - 4);
        if (this.world.isWalkableFor(px, py, cfg.flight, cfg.swim)) return { x: px, y: py };
      }
    }
    const point = this.world.randomLandPoint(this.rng);
    return point ? { x: point.x, y: point.y } : null;
  }
}





