/**
 * EcoChain shared simulation types.
 *
 * Expansion Update 1 keeps the original grass/bush/rabbit/deer/wolf data shape
 * additive: every new field on Plant/Animal is optional when reading old v1 saves,
 * and the simulation normalises them on restore.
 */

export type PlantSpecies = 'grass' | 'bush' | 'tree' | 'mushroom';
export type AnimalSpecies =
  | 'rabbit'
  | 'deer'
  | 'wolf'
  | 'elephant'
  | 'tiger'
  | 'bear'
  | 'snake'
  | 'crocodile'
  | 'seedbird'
  | 'hawk';
export type SpeciesId = PlantSpecies | AnimalSpecies;
/** Owner approved Tiger only; the big-cat slot is not further split. */
export type BigCatSpecies = 'tiger';
export type ToolId = SpeciesId | 'erase' | 'pan' | 'inspect' | 'cull';
export type Weather = 'clear' | 'rain' | 'fog' | 'wind';
export type DisasterType =
  | 'fire'
  | 'drought'
  | 'flood'
  | 'disease'
  | 'heat'
  | 'cold'
  | 'landslide'
  | 'earthquake';
export type AnimalState =
  | 'wander'
  | 'seekFood'
  | 'hunt'
  | 'flee'
  | 'rest'
  | 'sleep'
  | 'ambush'
  | 'stalk'
  | 'court'
  | 'nest';

export type AnimalTargetType = 'plant' | 'animal' | null;
export type GoalKind = 'food' | 'prey' | 'nest' | null;

export type BiomeId = 'meadow' | 'savanna' | 'forest' | 'mountain' | 'cliff' | 'beach' | 'coast' | 'lake';

export type ActivityCycle = 'diurnal' | 'nocturnal' | 'crepuscular' | 'cathemeral';

export type AnimalRole = 'herbivore' | 'omnivore' | 'predator';
export type AnimalCategory = 'herbivore' | 'predator' | 'omnivore' | 'bird';
export type SizeClass = 'tiny' | 'small' | 'medium' | 'large' | 'huge';

export interface MemoryEntry {
  x: number;
  y: number;
  kind: 'food' | 'prey' | 'nest';
  /** 0..1, decays over game days. */
  strength: number;
  /** Game days since the memory was written. */
  age: number;
}

export interface Plant {
  id: number;
  species: PlantSpecies;
  x: number;
  y: number;
  age: number;
  size: number;
  health: number;
  cooldown: number;
  variant: number;
  sway: number;
}

export interface Animal {
  id: number;
  species: AnimalSpecies;
  x: number;
  y: number;
  age: number;
  lifespan: number;
  energy: number;
  health: number;
  state: AnimalState;
  targetId: number | null;
  targetType: AnimalTargetType;
  wanderAngle: number;
  decisionTimer: number;
  attackTimer: number;
  movementPhase: number;
  facing: number;
  reproCooldown: number;
  gestation: number;
  sick: boolean;
  infection: number;
  variant: number;
  lastMeal: number;

  // ── Expansion Update 1 (all optional when reading v1 saves) ─────────
  /** 0..1 wound severity; slows movement, drains energy and can kill. */
  injury: number;
  /** 0..1 venom load from snake bites; damages health over time. */
  venom: number;
  /** Game days until a wound has fully knitted. */
  injuryTimer: number;
  /** Up to 4 remembered productive places. */
  memory: MemoryEntry[];
  /** Stable herd/pack identifier assigned at birth or seeding. */
  packId: number;
  nestX: number | null;
  nestY: number | null;
  /** Territory / bedding centre used for wandering and shelter. */
  homeX: number;
  homeY: number;
  /** Night-time or rest sleep budget in real simulation seconds. */
  sleepTimer: number;
  restTimer: number;
  ambushTimer: number;
  /** Travel goal derived from memory or scent (distinct from a concrete target). */
  goalX: number | null;
  goalY: number | null;
  goalKind: GoalKind;
  /** Days spent in the current injury state (for recovery). */
  woundedAge: number;
}

export interface HistoryPoint {
  day: number;
  time: number;
  grass: number;
  bush: number;
  tree: number;
  mushroom: number;
  rabbit: number;
  deer: number;
  wolf: number;
  elephant: number;
  tiger: number;
  bear: number;
  snake: number;
  crocodile: number;
  seedbird: number;
  hawk: number;
}

export type EventKind =
  | 'birth'
  | 'death'
  | 'hunt'
  | 'disaster'
  | 'weather'
  | 'milestone'
  | 'nature'
  | 'ecology';

export interface SimEvent {
  id: number;
  day: number;
  time: number;
  kind: EventKind;
  message: string;
}

export interface DeathTally {
  age: number;
  starvation: number;
  predation: number;
  disease: number;
  fire: number;
  flood: number;
  heat: number;
  cold: number;
  landslide: number;
  earthquake: number;
  injury: number;
  culled: number;
  unknown: number;
}

export interface Totals {
  births: number;
  deaths: number;
  predation: number;
  plantDeaths: number;
  plantBirths: number;
  deathsBy: DeathTally;
  birthsBy: Record<AnimalSpecies, number>;
}

export interface FireCell {
  ix: number;
  iy: number;
  intensity: number;
}

export interface DisasterState {
  type: DisasterType;
  species: AnimalSpecies | null;
  remaining: number;
  elapsed: number;
  startX: number;
  startY: number;
  fireCells: FireCell[];
  /** Impact radius for landslides / earthquakes, in world units. */
  radius: number;
  /** 0..1 severity flavour used by the renderer and message text. */
  severity: number;
}

export interface WindState {
  /** Direction the wind blows toward, radians. */
  angle: number;
  /** 0..1 strength. */
  strength: number;
}

export interface EnvironmentSnapshot {
  moisture: number;
  fertility: number;
  sunlight: number;
  temperature: number;
  health: number;
  /** 0..1 fraction of daylight, already weather-adjusted. */
  daylight: number;
}

export interface SimSnapshot {
  counts: Record<SpeciesId, number>;
  adults: Record<AnimalSpecies, number>;
  juveniles: Record<AnimalSpecies, number>;
  totalAnimals: number;
  totalPlants: number;
  environment: EnvironmentSnapshot;
  totals: Totals;
  history: HistoryPoint[];
  events: SimEvent[];
  weather: Weather;
  wind: WindState;
  disaster: DisasterState | null;
  calendar: CalendarInfo;
  speed: number;
  paused: boolean;
  autosavedAt: number | null;
}

export interface CalendarInfo {
  year: number;
  monthIndex: number;
  monthName: string;
  dayOfMonth: number;
  dayOfYear: number;
  dayNumber: number;
  season: Season;
  seasonName: string;
  hour: number;
  minute: number;
  isNight: boolean;
  sunFactor: number;
  timeLabel: string;
  dateLabel: string;
}

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export type VisualEffectKind =
  | 'birth'
  | 'death'
  | 'hunt'
  | 'place'
  | 'remove'
  | 'disaster'
  | 'mate'
  | 'eat'
  | 'nature'
  | 'warning'
  | 'injury'
  | 'nest'
  | 'recovery'
  | 'cull';

export interface VisualEffect {
  id: number;
  kind: VisualEffectKind;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color?: string;
  icon?: string;
}

/**
 * Legacy save from the original release. Accepted verbatim so existing
 * player islands keep loading after the expansion.
 */
export interface SavedGameV1 {
  version: 1;
  savedAt: number;
  seed: number;
  rngState: number;
  time: number;
  nextId: number;
  weather: Weather;
  speed: number;
  paused: boolean;
  plants: Plant[];
  animals: Animal[];
  history: HistoryPoint[];
  events: SimEvent[];
  totals: Totals;
  disaster: DisasterState | null;
  moisture: number[];
  fertility: number[];
  scorch: number[];
  nextSampleDay: number;
  nextEventId: number;
}

export interface SavedGameV2 {
  version: 2;
  savedAt: number;
  seed: number;
  rngState: number;
  time: number;
  nextId: number;
  weather: Weather;
  speed: number;
  paused: boolean;
  plants: Plant[];
  animals: Animal[];
  history: HistoryPoint[];
  events: SimEvent[];
  totals: Totals;
  disaster: DisasterState | null;
  moisture: number[];
  fertility: number[];
  scorch: number[];
  /** Dead organic matter waiting for decomposers. */
  litter: number[];
  /** Slowly healing ground scars from landslides and quakes. */
  scar: number[];
  windAngle: number;
  windStrength: number;
  nextSampleDay: number;
  nextEventId: number;
  nextPackId: number;
}

export type SavedGame = SavedGameV1 | SavedGameV2;

export type SpeciesConfigBase = {
  id: SpeciesId;
  label: string;
  plural: string;
  color: string;
  darkColor: string;
  accent: string;
  description: string;
  maxPopulation: number;
  /** Biomes where the species is at home; outside them life is harder. */
  habitats: BiomeId[];
};

export interface PlantConfig extends SpeciesConfigBase {
  kind: 'plant';
  role: 'producer' | 'decomposer';
  growthPerDay: number;
  spreadPerDay: number;
  spreadRadius: number;
  densityRadius: number;
  densityLimit: number;
  minMoisture: number;
  preferredMoisture: number;
  fertilityUse: number;
  spreadCooldownMin: number;
  spreadCooldownMax: number;
  initialSize: number;
  /** Energy restored per unit of plant matter eaten. */
  energyValue: number;
  /** 0..1 shading that slows evaporation underneath. */
  shade: number;
  seedType: 'wind' | 'animal' | 'spore';
  /** Decomposers raise nearby fertility while feeding on litter. */
  litterUse: number;
  /** Pioneer species colonise burned ground quickly. */
  pioneer: boolean;
  /** Maximum size reached by growth. */
  maxSize: number;
}

export interface AnimalConfig extends SpeciesConfigBase {
  kind: 'animal';
  role: AnimalRole;
  category: AnimalCategory;
  trophicLevel: number;
  sizeClass: SizeClass;
  lifespanMin: number;
  lifespanMax: number;
  matureAge: number;
  energyDrainPerDay: number;
  moveSpeed: number;
  fleeSpeed: number;
  /** Flight speed when airborne (0 = cannot fly). */
  flySpeed: number;
  perception: number;
  eatRadius: number;
  hungerThreshold: number;
  mateEnergy: number;
  mateRadius: number;
  reproCooldown: number;
  gestation: number;
  offspringMin: number;
  offspringMax: number;
  preferredFood: PlantSpecies[];
  /** Energy gained by a predator per successful kill of this species. */
  nutrition: number;
  canHunt: AnimalSpecies[];
  /** Generic food value; prey nutrition is read from the prey config. */
  predationValue: number;
  categoryLabel: string;
  activity: ActivityCycle;
  /** 1 = strongest; used for ambush strikes and retaliation. */
  attackSkill: number;
  /** 0..1, reduces incoming injury and retaliates against attackers. */
  defense: number;
  /** 0..1, proportion of a failed attack that becomes a wound. */
  injuryPower: number;
  /** Venom adds a damage-over-time effect on failed/fatal strikes. */
  venomous: boolean;
  flight: boolean;
  swim: boolean;
  ambush: boolean;
  cooperative: boolean;
  buildsNest: boolean;
  /** Target herd/pack size; 1 means solitary. */
  groupSize: number;
  /** Energy per day recovered while sleeping. */
  sleepRecovery: number;
  /** Extra perception gained per nearby group member. */
  vigilance: number;
  /** How strongly the animal follows remembered places (0..1). */
  memorySkill: number;
  /** Scent detection multiplier beyond direct sight. */
  scentRange: number;
  biteRate: number;
  /** Name used for offspring in event messages. */
  babyName: string;
  /** Preferred biome for nesting/bedding, if any. */
  nestBiome: BiomeId | null;
}

export type SpeciesConfig = PlantConfig | AnimalConfig;
