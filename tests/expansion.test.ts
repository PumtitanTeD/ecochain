/**
 * Expansion Update 1 acceptance suite.
 *
 * These tests exercise the public simulation/persistence API only. They are
 * intentionally behavioural: where the spec talks about observable outcomes
 * (sleeping, injury, nests, cascades, recovery) the assertions look at the
 * live state rather than private helpers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ANIMAL_CONFIG,
  ANIMAL_SPECIES,
  BALANCE,
  BIOME_ORDER,
  PLANT_CONFIG,
  PLANT_SPECIES,
  SPECIES_CONFIG,
  SPECIES_ORDER,
  TIME,
} from '../src/game/config';
import { buildFoodWeb, predatorsOf } from '../src/game/foodweb';
import {
  SAVE_SLOTS,
  deleteSlot,
  exportSaveText,
  listSlots,
  loadSlot,
  parseImportText,
  saveGameToSlot,
} from '../src/game/persistence';
import { Simulation } from '../src/game/simulation';
import type {
  Animal,
  BiomeId,
  DisasterType,
  EnvironmentSnapshot,
  Plant,
  SpeciesId,
  Weather,
} from '../src/game/types';

// ── Helpers ──────────────────────────────────────────────────────────

interface Point {
  x: number;
  y: number;
}

function firstPlant(sim: Simulation): Plant {
  const plant = sim.plants[0];
  if (!plant) throw new Error('expected the simulation to contain at least one plant');
  return plant;
}

function animalOf(sim: Simulation, species: Animal['species']): Animal {
  const animal = sim.animals.find((entry) => entry.species === species);
  if (!animal) throw new Error(`expected a ${species} on the island`);
  return animal;
}

function findLand(sim: Simulation, biome?: BiomeId, from: Point = { x: 200, y: 200 }): Point {
  for (let y = 180; y < sim.world.height - 180; y += 17) {
    for (let x = 180; x < sim.world.width - 180; x += 17) {
      if (!sim.world.isWalkable(x, y)) continue;
      if (biome && sim.world.biomeIdAt(x, y) !== biome) continue;
      return { x, y };
    }
  }
  throw new Error(`no walkable ${biome ?? 'land'} found near ${from.x},${from.y}`);
}

function findFarLand(sim: Simulation, from: Point, minDistance: number): Point {
  for (let y = 200; y < sim.world.height - 200; y += 23) {
    for (let x = 200; x < sim.world.width - 200; x += 23) {
      if (!sim.world.isWalkable(x, y)) continue;
      if (Math.hypot(x - from.x, y - from.y) < minDistance) continue;
      return { x, y };
    }
  }
  throw new Error('no distant land found');
}

function maxOf(array: Float32Array): number {
  let max = 0;
  for (const value of array) if (value > max) max = value;
  return max;
}

function sumOf(array: Float32Array): number {
  let sum = 0;
  for (const value of array) sum += value;
  return sum;
}

function lastEventId(sim: Simulation): number {
  return sim.events[sim.events.length - 1]?.id ?? 0;
}

function hasDisasterEvent(sim: Simulation, afterId: number, pattern: RegExp): boolean {
  return sim.events.some(
    (event) => event.id > afterId && event.kind === 'disaster' && pattern.test(event.message),
  );
}

// ── localStorage stub (persistence runs against window.localStorage) ──

class MemoryStorage implements Storage {
  private readonly store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

const storage = new MemoryStorage();
const globalWindow = globalThis as unknown as { window?: { localStorage: Storage } };

beforeAll(() => {
  globalWindow.window = { localStorage: storage };
});

afterAll(() => {
  delete globalWindow.window;
  storage.clear();
});

/** Convert a current save into the shape written by the original release. */
interface LegacySaveRecord {
  version: number;
  animals: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

function toLegacyV1Save(sim: Simulation): LegacySaveRecord {
  const raw = JSON.parse(JSON.stringify(sim.serialize(900))) as LegacySaveRecord;
  raw.version = 1;
  for (const key of ['litter', 'scar', 'windAngle', 'windStrength', 'nextPackId']) delete raw[key];
  const legacyAnimalKeys = [
    'injury',
    'venom',
    'injuryTimer',
    'memory',
    'packId',
    'nestX',
    'nestY',
    'homeX',
    'homeY',
    'sleepTimer',
    'restTimer',
    'ambushTimer',
    'goalX',
    'goalY',
    'goalKind',
    'woundedAge',
  ];
  for (const animal of raw.animals) for (const key of legacyAnimalKeys) delete animal[key];
  return raw;
}

// ── 1. Species roster ────────────────────────────────────────────────

describe('Expansion species roster', () => {
  it('defines all 14 species and populates a fresh island with every one', { timeout: 60_000 }, () => {
    expect(PLANT_SPECIES).toHaveLength(4);
    expect(ANIMAL_SPECIES).toHaveLength(10);
    expect(SPECIES_ORDER).toHaveLength(14);
    expect(new Set(SPECIES_ORDER).size).toBe(14);

    for (const id of SPECIES_ORDER) {
      const config = SPECIES_CONFIG[id];
      expect(config, `${id} is missing from SPECIES_CONFIG`).toBeDefined();
      expect(config.id).toBe(id);
      expect(config.label.length).toBeGreaterThan(0);
      expect(config.maxPopulation).toBeGreaterThan(0);
      expect(config.habitats.length).toBeGreaterThan(0);
    }
    expect(Object.keys(SPECIES_CONFIG).sort()).toEqual([...SPECIES_ORDER].sort());

    const sim = new Simulation();
    const counts = sim.getSpeciesCounts();
    expect(Object.keys(counts).sort()).toEqual([...SPECIES_ORDER].sort());
    for (const id of SPECIES_ORDER) {
      expect(counts[id], `${id} was not seeded on a fresh island`).toBeGreaterThan(0);
    }

    // The expansion cast explicitly listed by the brief.
    for (const species of ['tree', 'mushroom', 'elephant', 'tiger', 'bear', 'snake', 'crocodile', 'seedbird', 'hawk'] as const) {
      expect(counts[species], `${species} count`).toBeGreaterThan(0);
    }
    expect(sim.plants.some((plant) => plant.species === 'tree')).toBe(true);
    expect(sim.plants.some((plant) => plant.species === 'mushroom')).toBe(true);
    for (const species of ['elephant', 'tiger', 'bear', 'snake', 'crocodile', 'seedbird', 'hawk'] as const) {
      expect(sim.animals.some((animal) => animal.species === species), `${species} animal`).toBe(true);
    }
    expect(sim.getSnapshot().totalAnimals).toBeGreaterThan(0);
    expect(sim.getSnapshot().totalPlants).toBeGreaterThan(0);
  });
});

// ── 2. Biomes, topology and movement ─────────────────────────────────

describe('Expansion island biomes', () => {
  it('contains every biome, keeps walkable land connected and makes cliffs impassable', { timeout: 60_000 }, () => {
    const sim = new Simulation({ populated: false });
    const { world } = sim;

    const present = new Set<BiomeId>();
    const cliffs: Point[] = [];
    for (let iy = 0; iy < world.rows; iy += 1) {
      for (let ix = 0; ix < world.cols; ix += 1) {
        const index = iy * world.cols + ix;
        const biome = world.biomeIdAtIndex(index);
        present.add(biome);
        if (biome === 'cliff') {
          cliffs.push({
            x: ix * world.cellSize + world.cellSize / 2,
            y: iy * world.cellSize + world.cellSize / 2,
          });
        }
      }
    }
    for (const biome of BIOME_ORDER) {
      expect(present.has(biome), `biome ${biome} never occurs on the island`).toBe(true);
    }
    expect(cliffs.length).toBeGreaterThan(0);
    for (let i = 0; i < cliffs.length; i += 7) {
      const cliff = cliffs[i];
      if (!cliff) continue;
      expect(world.isCliffAt(cliff.x, cliff.y)).toBe(true);
      expect(world.isWalkable(cliff.x, cliff.y), 'cliffs must not be walkable on foot').toBe(false);
      expect(world.isWalkableFor(cliff.x, cliff.y, false, false)).toBe(false);
      expect(world.isWalkableFor(cliff.x, cliff.y, true, false), 'birds can cross above cliffs').toBe(true);
    }

    // Flood fill the walkable grid from the island centre with 4-neighbour moves.
    const walkable = new Uint8Array(world.cols * world.rows);
    let walkableCount = 0;
    for (let iy = 0; iy < world.rows; iy += 1) {
      for (let ix = 0; ix < world.cols; ix += 1) {
        const index = iy * world.cols + ix;
        const x = ix * world.cellSize + world.cellSize / 2;
        const y = iy * world.cellSize + world.cellSize / 2;
        if (world.isWalkable(x, y)) {
          walkable[index] = 1;
          walkableCount += 1;
        }
      }
    }
    expect(world.isWalkable(1000, 700), 'island centre must be walkable').toBe(true);
    const start = world.cellIndexAt(1000, 700);
    const reached = new Uint8Array(world.cols * world.rows);
    const queue: number[] = [start];
    reached[start] = 1;
    let reachable = 0;
    while (queue.length > 0) {
      const index = queue.pop() as number;
      if (walkable[index] === 1) reachable += 1;
      const ix = index % world.cols;
      const iy = Math.floor(index / world.cols);
      const neighbours = [
        [ix + 1, iy],
        [ix - 1, iy],
        [ix, iy + 1],
        [ix, iy - 1],
      ] as const;
      for (const [nx, ny] of neighbours) {
        if (nx < 0 || ny < 0 || nx >= world.cols || ny >= world.rows) continue;
        const next = ny * world.cols + nx;
        if (walkable[next] !== 1 || reached[next] === 1) continue;
        reached[next] = 1;
        queue.push(next);
      }
    }
    expect(walkableCount).toBeGreaterThan(500);
    const fraction = reachable / walkableCount;
    expect(fraction, `only ${(fraction * 100).toFixed(2)}% of walkable land is reachable on foot`).toBeGreaterThanOrEqual(0.97);
  });

  it('lets crocodiles enter lake water while rabbits stay on land', () => {
    const sim = new Simulation({ populated: false });
    const { world } = sim;
    // The main lake in the island's north-west quadrant.
    const lake = { x: 648, y: 468 };
    expect(world.isLakeAt(lake.x, lake.y), 'expected the sample point to be inside the lake').toBe(true);
    expect(ANIMAL_CONFIG.crocodile.swim).toBe(true);
    expect(ANIMAL_CONFIG.rabbit.swim).toBe(false);

    expect(world.isWalkableFor(lake.x, lake.y, false, true), 'crocodile should be able to swim into the lake').toBe(true);
    expect(world.isWalkableFor(lake.x, lake.y, false, false), 'rabbits cannot enter lake water').toBe(false);

    // A crocodile placed into the lake settles there.
    const placed = sim.placeSpecies('crocodile', lake.x, lake.y);
    expect(placed.ok).toBe(true);
    const crocodile = animalOf(sim, 'crocodile');
    expect(world.isLakeAt(crocodile.x, crocodile.y) || world.isWalkable(crocodile.x, crocodile.y)).toBe(true);
  });
});

// ── 3. Day/night cycles and sleep ────────────────────────────────────

describe('Expansion day/night activity', () => {
  function nightScene(): Simulation {
    const sim = new Simulation({ populated: false });
    const meadow = findLand(sim, 'meadow');
    for (let i = 0; i < 3; i += 1) sim.placeSpecies('rabbit', meadow.x + i * 7, meadow.y + (i % 2) * 5);
    const far = findFarLand(sim, meadow, 640);
    sim.placeSpecies('tiger', far.x, far.y);
    for (const animal of sim.animals) {
      animal.energy = 0.92;
      animal.age = 5;
      animal.reproCooldown = 99;
    }
    sim.time = (22 / 24) * TIME.daySeconds;
    return sim;
  }

  it('sleeps diurnal rabbits at night, keeps nocturnal tigers active, and reverses at midday', { timeout: 60_000 }, () => {
    const sim = nightScene();
    const rabbits = sim.animals.filter((animal) => animal.species === 'rabbit');
    const tiger = animalOf(sim, 'tiger');

    sim.advanceSimSeconds(4);
    const night = sim.getCalendar();
    expect(night.isNight).toBe(true);
    for (const rabbit of rabbits) {
      expect(rabbit.state, 'diurnal rabbits should be asleep at 22:00').toBe('sleep');
    }
    expect(tiger.state, 'nocturnal tigers should not sleep at 22:00').not.toBe('sleep');

    sim.time = (12 / 24) * TIME.daySeconds;
    sim.advanceSimSeconds(4);
    expect(sim.getCalendar().isNight).toBe(false);
    for (const rabbit of rabbits) {
      expect(rabbit.state, 'diurnal rabbits should be awake at midday').not.toBe('sleep');
    }
    expect(tiger.state, 'nocturnal tigers should sleep through midday').toBe('sleep');
  });

  it('recovers energy while asleep and wakes when a predator is near', { timeout: 60_000 }, () => {
    const sim = new Simulation({ populated: false });
    const meadow = findLand(sim, 'meadow');
    sim.placeSpecies('rabbit', meadow.x, meadow.y);
    const rabbit = animalOf(sim, 'rabbit');
    rabbit.energy = 0.8;
    rabbit.age = 5;
    rabbit.reproCooldown = 99;
    sim.time = (22 / 24) * TIME.daySeconds;
    sim.advanceSimSeconds(3);
    expect(rabbit.state).toBe('sleep');

    const energyBefore = rabbit.energy;
    sim.advanceSimSeconds(20);
    expect(rabbit.energy, 'sleeping animals should recover energy').toBeGreaterThan(energyBefore + 0.003);

    // A well-fed tiger (energy above its hunger threshold, so it will not hunt)
    // is placed right beside the sleeping rabbit. The rabbit's threat radius is
    // perception * 0.85 + herd vigilance = 112 + 50 = 162 units. It should wake
    // and flee immediately; sample short slices because a fleeing rabbit moves
    // out of range and then settles back to sleep.
    const startX = rabbit.x;
    const startY = rabbit.y;
    sim.placeSpecies('tiger', rabbit.x + 30, rabbit.y);
    const tiger = animalOf(sim, 'tiger');
    tiger.energy = 0.95;
    let woke = false;
    for (let slice = 0; slice < 3; slice += 1) {
      sim.advanceSimSeconds(0.4);
      if (rabbit.state !== 'sleep') woke = true;
    }
    expect(tiger.state).not.toBe('sleep');
    expect(
      woke,
      'sleeping prey should wake/flee when an awake predator is within threat range',
    ).toBe(true);
    expect(
      Math.hypot(rabbit.x - startX, rabbit.y - startY),
      'a woken rabbit should move away from the predator',
    ).toBeGreaterThan(5);
  });
});

// ── 4. Wind ──────────────────────────────────────────────────────────

describe('Expansion wind', () => {
  it('drifts over time, strengthens in windy weather and does not stop plant spread', { timeout: 90_000 }, () => {
    const sim = new Simulation({ populated: false });
    const meadow = findLand(sim, 'meadow');
    sim.placeSpecies('grass', meadow.x, meadow.y);
    const grass = firstPlant(sim);
    grass.size = 1;
    grass.health = 1;
    grass.cooldown = 0;
    const plantsBefore = sim.plants.length;

    const angleBefore = sim.wind.angle;
    const strengthBefore = sim.wind.strength;
    sim.advanceSimSeconds(12);
    expect(Math.abs(sim.wind.angle - angleBefore), 'wind angle should drift').toBeGreaterThan(1e-9);
    expect(Math.abs(sim.wind.strength - strengthBefore), 'wind strength should drift').toBeGreaterThan(1e-12);

    expect(sim.setWeather('wind' as Weather)).toBe(true);
    expect(sim.wind.strength, 'a windy sky should raise wind strength').toBeGreaterThan(strengthBefore + 0.2);
    sim.advanceSimSeconds(TIME.daySeconds * 20);
    expect(sim.wind.strength).toBeGreaterThan(0.7);
    expect(sim.wind.angle).not.toBeCloseTo(angleBefore, 6);

    expect(sim.plants.length, 'grass should still spread in windy weather').toBeGreaterThan(plantsBefore);
    expect(sim.totals.plantBirths).toBeGreaterThan(0);
  });
});

// ── 5. Wildfire recovery ─────────────────────────────────────────────

describe('Expansion wildfire recovery', () => {
  it('burns a scar, then recovers gradually under rain with fresh grass on burned ground', { timeout: 180_000 }, () => {
    const sim = new Simulation();
    expect(sim.triggerDisaster('fire').ok).toBe(true);
    const burnEventId = lastEventId(sim);
    sim.advanceSimSeconds(TIME.daySeconds * 0.5);
    expect(maxOf(sim.scorch)).toBeGreaterThan(0.1);

    let guard = 0;
    while (sim.disaster && guard < 40) {
      sim.advanceSimSeconds(TIME.daySeconds * 0.2);
      guard += 1;
    }
    expect(sim.disaster, 'the wildfire should burn itself out').toBeNull();

    const scorchBefore = maxOf(sim.scorch);
    expect(scorchBefore, 'burned cells should carry a scorch mark').toBeGreaterThan(0.3);
    const scorchedCells = new Set<number>();
    for (let i = 0; i < sim.scorch.length; i += 1) {
      if ((sim.scorch[i] ?? 0) > 0.05) scorchedCells.add(i);
    }
    expect(scorchedCells.size).toBeGreaterThan(0);
    const plantsBeforeRain = new Set(sim.plants.map((plant) => plant.id));

    // Rain does not erase the burn instantly.
    expect(sim.setWeather('rain')).toBe(true);
    sim.advanceSimSeconds(5);
    const scorchAfterFiveSeconds = maxOf(sim.scorch);
    expect(scorchAfterFiveSeconds, 'scorched ground must recover over time, not in seconds').toBeGreaterThan(
      scorchBefore - 0.2,
    );

    // One day of rain is not a scripted full recovery either; keep scanning for
    // the first small grass seedling that colonises a previously burned cell.
    // Capture its size on discovery: it will have grown by the end of the run.
    let seedling: { plant: Plant; sizeAtDiscovery: number } | null = null;
    let scorchAfter = scorchAfterFiveSeconds;
    for (let chunk = 0; chunk < 16; chunk += 1) {
      sim.advanceSimSeconds(TIME.daySeconds * 0.5);
      scorchAfter = maxOf(sim.scorch);
      if (seedling) continue;
      const fresh = sim.plants.filter(
        (plant) => !plantsBeforeRain.has(plant.id) && plant.species === 'grass' && plant.size < 0.5,
      );
      const found = fresh.find((plant) => scorchedCells.has(sim.world.cellIndexAt(plant.x, plant.y)));
      if (found) seedling = { plant: found, sizeAtDiscovery: found.size };
    }

    expect(scorchAfter, 'rain should reduce the maximum scorch over several days').toBeLessThan(scorchBefore);
    expect(seedling, 'new small grass should appear on previously scorched cells during recovery').not.toBeNull();
    if (seedling) {
      expect(seedling.sizeAtDiscovery).toBeLessThan(0.5);
      expect(scorchedCells.has(sim.world.cellIndexAt(seedling.plant.x, seedling.plant.y))).toBe(true);
    }
    expect(hasDisasterEvent(sim, burnEventId, /wildfire burns itself out/i)).toBe(true);
  });
});

// ── 6. Advanced AI observables ───────────────────────────────────────

describe('Expansion advanced AI', () => {
  it('writes a food memory after a hungry herbivore feeds', { timeout: 60_000 }, () => {
    const sim = new Simulation({ populated: false });
    const meadow = findLand(sim, 'meadow');
    sim.placeSpecies('grass', meadow.x + 10, meadow.y);
    const grass = firstPlant(sim);
    grass.size = 1;
    grass.health = 1;
    grass.cooldown = 9;
    sim.placeSpecies('rabbit', meadow.x, meadow.y);
    const rabbit = animalOf(sim, 'rabbit');
    rabbit.energy = 0.2;
    rabbit.age = 3;
    rabbit.reproCooldown = 99;

    sim.advanceSimSeconds(30);
    expect(rabbit.memory.length, 'a feeding animal should remember the food source').toBeGreaterThan(0);
    expect(rabbit.memory.some((entry) => entry.kind === 'food')).toBe(true);
    expect(rabbit.memory.some((entry) => entry.strength > 0)).toBe(true);
  });

  it('injures animals during failed or partial hunts', { timeout: 120_000 }, () => {
    let maxInjured = 0;
    let maxInjury = 0;
    let injuryDeaths = 0;
    let predation = 0;
    for (let trial = 0; trial < 3 && maxInjured === 0 && injuryDeaths === 0; trial += 1) {
      const sim = new Simulation({ seed: 0x5eedc0de + trial, populated: false });
      const meadow = findLand(sim, 'meadow');
      sim.placeSpecies('wolf', meadow.x, meadow.y);
      for (let i = 0; i < 8; i += 1) {
        sim.placeSpecies('rabbit', meadow.x + 30 + i * 9, meadow.y + (i % 2) * 14);
      }
      for (const animal of sim.animals) {
        animal.energy = 0.45;
        animal.health = 0.8;
        animal.reproCooldown = 40;
      }
      // Wounds heal, so sample the run instead of only inspecting the final state.
      for (let slice = 0; slice < 60; slice += 1) {
        sim.advanceSimSeconds(TIME.daySeconds * 0.05);
        maxInjured = Math.max(maxInjured, sim.animals.filter((animal) => animal.injury > 0).length);
        for (const animal of sim.animals) maxInjury = Math.max(maxInjury, animal.injury);
        injuryDeaths = Math.max(injuryDeaths, sim.totals.deathsBy.injury);
      }
      predation += sim.totals.predation;
    }
    expect(predation, 'the predator-prey trial should produce hunts').toBeGreaterThan(0);
    expect(maxInjury, 'failed/partial hunts should leave a measurable wound').toBeGreaterThan(0);
    expect(maxInjured + injuryDeaths, 'failed/partial hunts should injure or kill via injury').toBeGreaterThan(0);
  });

  it('builds a nest when a nest-building species reproduces', { timeout: 60_000 }, () => {
    const sim = new Simulation({ populated: false });
    const meadow = findLand(sim, 'meadow');
    sim.placeSpecies('rabbit', meadow.x, meadow.y);
    sim.placeSpecies('rabbit', meadow.x + 20, meadow.y + 5);
    for (const animal of sim.animals) {
      animal.age = 2;
      animal.energy = 1;
      animal.health = 1;
      animal.reproCooldown = 0;
    }

    sim.advanceSimSeconds(TIME.daySeconds * 2.5);
    expect(sim.totals.births, 'the pair should reproduce').toBeGreaterThan(0);
    const nester = sim.animals.find(
      (animal) => animal.species === 'rabbit' && animal.nestX !== null && animal.nestY !== null,
    );
    expect(nester, 'a nest-building rabbit should settle a nest around courtship').toBeDefined();
    if (nester && nester.nestX !== null && nester.nestY !== null) {
      expect(sim.world.isWalkableFor(nester.nestX, nester.nestY, false, false)).toBe(true);
    }
  });

  it('seeds wolves into a shared pack and lets that pack hunt', { timeout: 90_000 }, () => {
    expect(ANIMAL_CONFIG.wolf.cooperative).toBe(true);
    const sim = new Simulation();
    const wolves = sim.animals.filter((animal) => animal.species === 'wolf');
    expect(wolves.length).toBeGreaterThanOrEqual(2);
    const packIds = new Set(wolves.map((wolf) => wolf.packId));
    expect(packIds.size, 'seeded wolves should share one pack id').toBe(1);
    const seedPack = wolves[0]?.packId ?? -1;
    expect(seedPack).toBeGreaterThan(0);

    const alpha = wolves[0];
    if (!alpha) throw new Error('expected a seeded wolf');
    for (let i = 0; i < 8; i += 1) {
      sim.placeSpecies('rabbit', alpha.x + 32 + i * 8, alpha.y + (i % 2) * 12);
    }
    for (const animal of sim.animals) {
      if (animal.species === 'wolf') animal.energy = 0.5;
      animal.reproCooldown = 30;
    }
    sim.advanceSimSeconds(TIME.daySeconds * 3);
    expect(sim.totals.predation, 'the wolf pack should recorded a hunt').toBeGreaterThan(0);
    expect(sim.totals.deathsBy.predation).toBeGreaterThan(0);
    const survivors = sim.animals.filter((animal) => animal.species === 'wolf');
    expect(survivors.length).toBeGreaterThan(0);
    expect(survivors.every((wolf) => wolf.packId === seedPack), 'surviving wolves should keep their pack id').toBe(true);
  });
});

// ── 7. Food web and trophic cascade ─────────────────────────────────

describe('Expansion food web', () => {
  function countsOfOne(): Record<SpeciesId, number> {
    const counts = {} as Record<SpeciesId, number>;
    for (const id of SPECIES_ORDER) counts[id] = 1;
    return counts;
  }

  it('builds a 14-node web with the expected hunt and decomposer links', () => {
    const web = buildFoodWeb(countsOfOne());
    expect(web.nodes).toHaveLength(14);
    expect(new Set(web.nodes.map((node) => node.id))).toEqual(new Set(SPECIES_ORDER));
    for (const node of web.nodes) {
      expect(node.count).toBe(1);
      expect(node.extinct).toBe(false);
    }

    const hunt = new Set(web.links.filter((link) => link.kind === 'hunt').map((link) => `${link.from}->${link.to}`));
    for (const expected of [
      'wolf->deer',
      'tiger->deer',
      'hawk->seedbird',
      'crocodile->deer',
      'snake->rabbit',
      'bear->rabbit',
    ]) {
      expect(hunt.has(expected), `missing hunt link ${expected}`).toBe(true);
    }

    const litter = web.links.filter((link) => link.kind === 'litter');
    const nutrient = web.links.filter((link) => link.kind === 'nutrient');
    expect(litter.length).toBeGreaterThan(0);
    expect(nutrient.length).toBeGreaterThan(0);
    for (const link of litter) {
      expect(link.to).toBe('mushroom');
      expect(PLANT_CONFIG[link.from as Plant['species']].role).toBe('producer');
    }
    for (const link of nutrient) {
      expect(link.from).toBe('mushroom');
    }
    for (const producer of web.producers) {
      expect(PLANT_CONFIG[producer as Plant['species']].role).toBe('producer');
    }
    expect(web.apex).toEqual(expect.arrayContaining(['wolf', 'tiger', 'hawk']));

    expect(predatorsOf('rabbit')).toEqual(expect.arrayContaining(['wolf', 'tiger', 'bear', 'snake', 'crocodile', 'hawk']));
    expect(predatorsOf('deer')).toEqual(expect.arrayContaining(['wolf', 'tiger', 'bear', 'crocodile']));
    expect(predatorsOf('elephant')).toEqual([]);
  });

  it('shows a predator decline when its prey species is removed', { timeout: 120_000 }, () => {
    const scenario = new Simulation({ populated: false });
    const meadow = findLand(scenario, 'meadow');
    for (let i = 0; i < 6; i += 1) {
      scenario.placeSpecies('wolf', meadow.x - 120 + (i % 3) * 30, meadow.y + Math.floor(i / 3) * 26);
    }
    for (let i = 0; i < 12; i += 1) {
      scenario.placeSpecies('deer', meadow.x + 60 + (i % 4) * 26, meadow.y + 70 + Math.floor(i / 4) * 26);
    }
    for (const animal of scenario.animals) {
      animal.energy = 0.55;
      animal.reproCooldown = 90;
    }
    const snapshot = JSON.parse(JSON.stringify(scenario.serialize(500))) as never;

    const control = new Simulation({ populated: false });
    expect(control.restore(snapshot)).toBe(true);
    const treatment = new Simulation({ populated: false });
    expect(treatment.restore(snapshot)).toBe(true);

    const treatmentDeer = treatment.animals.filter((animal) => animal.species === 'deer');
    expect(control.animals.filter((animal) => animal.species === 'deer').length).toBe(12);
    for (const deer of treatmentDeer) {
      // Adjacent deer can fall inside the same cull circle, so skip ids that an
      // earlier removal already took out.
      if (!treatment.animalById.has(deer.id)) continue;
      const result = treatment.removeArea(deer.x, deer.y, 30);
      expect(result.ok).toBe(true);
    }
    expect(treatment.animals.filter((animal) => animal.species === 'deer')).toHaveLength(0);

    control.advanceSimSeconds(TIME.daySeconds * 6);
    treatment.advanceSimSeconds(TIME.daySeconds * 6);

    const wolfStats = (sim: Simulation): { count: number; avgEnergy: number } => {
      const wolves = sim.animals.filter((animal) => animal.species === 'wolf');
      const avgEnergy = wolves.reduce((sum, wolf) => sum + wolf.energy, 0) / Math.max(1, wolves.length);
      return { count: wolves.length, avgEnergy };
    };
    const controlWolves = wolfStats(control);
    const treatmentWolves = wolfStats(treatment);
    expect(control.animals.filter((animal) => animal.species === 'deer').length).toBeGreaterThan(0);
    const declined =
      treatmentWolves.count < controlWolves.count ||
      treatmentWolves.avgEnergy < controlWolves.avgEnergy;
    expect(
      declined,
      `removing deer should hurt wolves: control ${JSON.stringify(controlWolves)} vs treatment ${JSON.stringify(treatmentWolves)}`,
    ).toBe(true);
  });
});

// ── 8. Disasters ────────────────────────────────────────────────────

describe('Expansion disasters', () => {
  it('never starts on its own and rejects a second simultaneous disaster', { timeout: 30_000 }, () => {
    const sim = new Simulation();
    expect(sim.disaster).toBeNull();
    expect(sim.triggerDisaster('heat').ok).toBe(true);
    expect(sim.disaster?.type).toBe('heat');
    const second = sim.triggerDisaster('flood');
    expect(second.ok).toBe(false);
    expect(second.message.length).toBeGreaterThan(0);
    expect(sim.disaster?.type).toBe('heat');
  });

  it('runs all eight manual disasters to completion with effects and event messages', { timeout: 240_000 }, () => {
    const timedCases: Array<{
      type: Exclude<DisasterType, 'fire'>;
      duration: number;
      partialDays: number;
      endPattern: RegExp;
    }> = [
      { type: 'drought', duration: BALANCE.droughtDuration, partialDays: 1.5, endPattern: /drought breaks/i },
      { type: 'flood', duration: BALANCE.floodDuration, partialDays: 0.5, endPattern: /floodwaters recede/i },
      { type: 'disease', duration: BALANCE.diseaseDuration, partialDays: 0.1, endPattern: /sickness fades/i },
      { type: 'heat', duration: BALANCE.heatDuration, partialDays: 1, endPattern: /heatwave breaks/i },
      { type: 'cold', duration: BALANCE.coldDuration, partialDays: 1, endPattern: /cold snap loosens/i },
      { type: 'landslide', duration: BALANCE.landslideDuration, partialDays: 0.1, endPattern: /slope settles/i },
      { type: 'earthquake', duration: BALANCE.earthquakeDuration, partialDays: 0.1, endPattern: /tremors stop/i },
    ];

    for (const testCase of timedCases) {
      const sim = new Simulation();
      expect(sim.disaster, `${testCase.type} must not start automatically`).toBeNull();
      const envBefore: EnvironmentSnapshot = sim.getEnvironmentSnapshot();
      const eventId = lastEventId(sim);
      const result = sim.triggerDisaster(testCase.type);
      expect(result.ok, `${testCase.type} should be manually triggerable`).toBe(true);
      expect(sim.disaster?.type).toBe(testCase.type);
      expect(result.message.length).toBeGreaterThan(0);

      const scarBefore = maxOf(sim.scar);
      switch (testCase.type) {
        case 'drought':
          sim.advanceSimSeconds(TIME.daySeconds * testCase.partialDays);
          expect(sim.getEnvironmentSnapshot().moisture).toBeLessThan(envBefore.moisture);
          break;
        case 'flood':
          sim.advanceSimSeconds(TIME.daySeconds * testCase.partialDays);
          expect(sim.getFloodLevel()).toBeGreaterThan(0.2);
          break;
        case 'disease': {
          sim.advanceSimSeconds(TIME.daySeconds * testCase.partialDays);
          expect(sim.animals.filter((animal) => animal.sick).length).toBeGreaterThan(0);
          break;
        }
        case 'heat':
          sim.advanceSimSeconds(TIME.daySeconds * testCase.partialDays);
          expect(sim.getEnvironmentSnapshot().moisture).toBeLessThan(envBefore.moisture);
          expect(sim.getEnvironmentSnapshot().temperature).toBeGreaterThan(envBefore.temperature + 5);
          break;
        case 'cold':
          sim.advanceSimSeconds(TIME.daySeconds * testCase.partialDays);
          expect(sim.getEnvironmentSnapshot().temperature).toBeLessThan(envBefore.temperature - 5);
          break;
        case 'landslide':
        case 'earthquake': {
          const maxScar = maxOf(sim.scar);
          expect(maxScar, `${testCase.type} should scar the ground`).toBeGreaterThan(0);
          expect(maxScar).toBeGreaterThanOrEqual(scarBefore);
          const wounded = sim.animals.filter((animal) => animal.injury > 0).length;
          const deaths = sim.totals.deathsBy[testCase.type];
          expect(wounded + deaths, `${testCase.type} should injure or kill something`).toBeGreaterThan(0);
          break;
        }
      }

      const remainingDays = Math.max(0.1, testCase.duration + 0.3 - testCase.partialDays);
      sim.advanceSimSeconds(TIME.daySeconds * remainingDays);
      expect(sim.disaster, `${testCase.type} should end after its duration`).toBeNull();
      expect(
        hasDisasterEvent(sim, eventId, testCase.endPattern),
        `${testCase.type} should log an end-of-disaster event`,
      ).toBe(true);

      if (testCase.type === 'flood') expect(sim.totals.deathsBy.flood).toBeGreaterThan(0);
      if (testCase.type === 'disease') expect(sim.totals.deathsBy.disease).toBeGreaterThan(0);
      if (testCase.type === 'drought') expect(sim.plants.length).toBeGreaterThan(0);
    }

    // Wildfire is duration-driven by its burning cells rather than a fixed timer.
    const fire = new Simulation();
    expect(fire.disaster).toBeNull();
    const fireEventId = lastEventId(fire);
    expect(fire.triggerDisaster('fire').ok).toBe(true);
    expect(fire.disaster?.type).toBe('fire');
    fire.advanceSimSeconds(TIME.daySeconds * 1.2);
    expect(maxOf(fire.scorch)).toBeGreaterThan(0.05);
    expect(fire.totals.plantDeaths).toBeGreaterThan(0);
    let fireGuard = 0;
    while (fire.disaster && fireGuard < 40) {
      fire.advanceSimSeconds(TIME.daySeconds * 0.2);
      fireGuard += 1;
    }
    expect(fire.disaster, 'wildfire should burn itself out').toBeNull();
    expect(hasDisasterEvent(fire, fireEventId, /wildfire burns itself out/i)).toBe(true);
  });
});

// ── 9. Area removal / cull ──────────────────────────────────────────

describe('Expansion area removal', () => {
  it('removes only organisms inside the radius and records the cull tally', { timeout: 60_000 }, () => {
    const sim = new Simulation({ populated: false });
    const meadow = findLand(sim, 'meadow');
    for (let i = 0; i < 4; i += 1) sim.placeSpecies('grass', meadow.x + i * 15, meadow.y + (i % 2) * 12);
    for (let i = 0; i < 3; i += 1) sim.placeSpecies('rabbit', meadow.x + 20 + i * 12, meadow.y + 20);
    const outside = findFarLand(sim, meadow, 430);
    sim.placeSpecies('deer', outside.x, outside.y);
    const outsideDeer = animalOf(sim, 'deer');
    const outsideId = outsideDeer.id;
    const plantsBefore = sim.plants.length;
    const animalsBefore = sim.animals.length;
    const deathsBefore = sim.totals.deaths;

    const result = sim.removeArea(meadow.x + 30, meadow.y + 10, 160);
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/\d+ plants and \d+ animals removed/);
    const match = /(\d+) plants and (\d+) animals removed/.exec(result.message);
    expect(match).not.toBeNull();
    const reportedPlants = Number(match?.[1] ?? 0);
    const reportedAnimals = Number(match?.[2] ?? 0);
    expect(reportedPlants).toBeGreaterThan(0);
    expect(reportedAnimals).toBeGreaterThan(0);
    expect(plantsBefore - sim.plants.length).toBe(reportedPlants);
    expect(animalsBefore - sim.animals.length).toBe(reportedAnimals);
    expect(sim.totals.deathsBy.culled).toBe(reportedAnimals);
    expect(sim.totals.deaths).toBe(deathsBefore + reportedAnimals);
    expect(sim.animalById.has(outsideId), 'organisms outside the radius must survive').toBe(true);
    expect(sim.animals.some((animal) => animal.id === outsideId)).toBe(true);
    for (const animal of sim.animals) {
      expect(Math.hypot(animal.x - meadow.x, animal.y - meadow.y)).toBeGreaterThan(100);
    }
  });
});

// ── 10. Persistence ─────────────────────────────────────────────────

describe('Expansion persistence', () => {
  it('round-trips a v2 save with wind, litter, scar, memories, injuries, nests, packs and all 14 counts', { timeout: 60_000 }, () => {
    const sim = new Simulation();
    sim.setWind(1.15, 0.82);
    sim.setWeather('fog');
    sim.litter[12] = 0.6;
    sim.scar[9] = 0.35;
    const animal = sim.animals.find((entry) => entry.species === 'wolf') ?? sim.animals[0];
    if (!animal) throw new Error('expected animals on the populated island');
    animal.injury = 0.4;
    animal.venom = 0.15;
    animal.memory = [{ x: 500, y: 600, kind: 'food', strength: 0.8, age: 0.1 }];
    animal.nestX = 700;
    animal.nestY = 800;
    animal.packId = 7;
    sim.nextPackId = 77;
    const counts = sim.getSpeciesCounts();

    const saved = sim.serialize(4242);
    expect(saved.version).toBe(2);
    const clone = new Simulation();
    expect(clone.restore(JSON.parse(JSON.stringify(saved)) as never)).toBe(true);

    expect(clone.time).toBeCloseTo(sim.time, 6);
    expect(clone.weather).toBe('fog');
    expect(clone.wind.angle).toBeCloseTo(1.15, 6);
    expect(clone.wind.strength).toBeCloseTo(0.82, 6);
    expect(clone.litter.length).toBe(sim.litter.length);
    expect(clone.scar.length).toBe(sim.scar.length);
    expect(clone.litter[12] ?? 0).toBeCloseTo(0.6, 3);
    expect(clone.scar[9] ?? 0).toBeCloseTo(0.35, 3);
    expect(clone.nextPackId).toBe(77);
    expect(clone.getSpeciesCounts()).toEqual(counts);

    const restoredAnimal = clone.animalById.get(animal.id);
    expect(restoredAnimal).toBeDefined();
    if (restoredAnimal) {
      expect(restoredAnimal.injury).toBeCloseTo(0.4, 5);
      expect(restoredAnimal.venom).toBeCloseTo(0.15, 5);
      expect(restoredAnimal.nestX).toBeCloseTo(700, 5);
      expect(restoredAnimal.nestY).toBeCloseTo(800, 5);
      expect(restoredAnimal.packId).toBe(7);
      expect(restoredAnimal.memory).toHaveLength(1);
      expect(restoredAnimal.memory[0]?.kind).toBe('food');
      expect(restoredAnimal.memory[0]?.strength).toBeCloseTo(0.8, 5);
    }
  });

  it('upgrades a simulated v1 save with defaults while preserving species counts', { timeout: 60_000 }, () => {
    const sim = new Simulation();
    const counts = sim.getSpeciesCounts();
    const legacy = toLegacyV1Save(sim);
    expect(legacy.version).toBe(1);
    expect('litter' in legacy).toBe(false);
    expect('windAngle' in legacy).toBe(false);

    const clone = new Simulation();
    expect(clone.restore(legacy as never)).toBe(true);
    expect(clone.getSpeciesCounts()).toEqual(counts);
    expect(clone.wind.angle).toBeCloseTo(0.6, 6);
    expect(clone.wind.strength).toBeCloseTo(0.3, 6);
    expect(sumOf(clone.litter)).toBe(0);
    expect(sumOf(clone.scar)).toBe(0);
    expect(clone.nextPackId).toBeGreaterThan(0);
    for (const restored of clone.animals) {
      expect(restored.injury).toBe(0);
      expect(restored.memory).toEqual([]);
    }
    // Old species still work after the upgrade.
    for (const species of ['grass', 'bush', 'rabbit', 'deer', 'wolf'] as const) {
      expect(clone.getSpeciesCounts()[species]).toBe(counts[species]);
    }
  });

  it('rejects malformed restores without corrupting a live island', { timeout: 60_000 }, () => {
    const sim = new Simulation();
    const counts = sim.getSpeciesCounts();
    const time = sim.time;
    const animals = sim.animals.length;
    const valid = sim.serialize(1);

    const malformed: unknown[] = [
      null,
      {},
      { version: 3 },
      { ...valid, moisture: [1, 2, 3] },
      { ...valid, plants: 'not-an-array' },
      { ...valid, animals: null },
      { ...valid, scorch: [] },
    ];
    for (const candidate of malformed) {
      expect(sim.restore(candidate as never)).toBe(false);
    }
    expect(sim.time).toBe(time);
    expect(sim.animals.length).toBe(animals);
    expect(sim.getSpeciesCounts()).toEqual(counts);
  });

  it('exports and imports portable save text, including legacy raw saves', { timeout: 60_000 }, () => {
    const sim = new Simulation();
    sim.setWeather('rain');
    const counts = sim.getSpeciesCounts();
    const text = exportSaveText(sim, 3030);
    const parsed = parseImportText(text);
    expect(parsed.ok).toBe(true);
    expect(parsed.data?.version).toBe(2);
    const clone = new Simulation();
    expect(clone.restore(parsed.data as never)).toBe(true);
    expect(clone.time).toBeCloseTo(sim.time, 6);
    expect(clone.weather).toBe('rain');
    expect(clone.getSpeciesCounts()).toEqual(counts);

    const legacy = toLegacyV1Save(sim);
    const legacyParsed = parseImportText(JSON.stringify(legacy));
    expect(legacyParsed.ok).toBe(true);
    expect(legacyParsed.data?.version).toBe(1);
    expect(legacyParsed.message).toMatch(/legacy save imported/i);
    const legacyClone = new Simulation();
    expect(legacyClone.restore(legacyParsed.data as never)).toBe(true);
    expect(legacyClone.getSpeciesCounts()).toEqual(counts);

    expect(parseImportText('').ok).toBe(false);
    expect(parseImportText('not json').ok).toBe(false);
    expect(parseImportText('{}').ok).toBe(false);
    expect(parseImportText(JSON.stringify({ app: 'ecochain', save: { nope: true } })).ok).toBe(false);
  });

  it('manages autosave + three manual slots with backup recovery and legacy migration', { timeout: 60_000 }, () => {
    storage.clear();
    const sim = new Simulation();

    expect(listSlots().map((slot) => slot.id)).toEqual(SAVE_SLOTS);
    expect(listSlots().every((slot) => slot.exists === false)).toBe(true);

    for (let i = 0; i < SAVE_SLOTS.length; i += 1) {
      const slot = SAVE_SLOTS[i];
      if (!slot) continue;
      const savedAt = 1000 + i;
      const result = saveGameToSlot(sim, slot, savedAt);
      expect(result.ok, `save to ${slot}`).toBe(true);
      expect(result.slot).toBe(slot);
      const info = listSlots().find((entry) => entry.id === slot);
      expect(info?.exists).toBe(true);
      expect(info?.savedAt).toBe(savedAt);
      expect(info?.version).toBe(2);
      expect(info?.animals).toBe(sim.animals.length);
      expect(info?.plants).toBe(sim.plants.length);
      const loaded = loadSlot(slot);
      expect(loaded?.fromBackup).toBe(false);
      expect(loaded?.data.savedAt).toBe(savedAt);
    }

    // Manual save over the top + corrupt the primary -> loadSlot recovers backup.
    expect(saveGameToSlot(sim, 'slot1', 2000).ok).toBe(true);
    sim.advanceSimSeconds(TIME.daySeconds * 0.3);
    expect(saveGameToSlot(sim, 'slot1', 3000).ok).toBe(true);
    storage.setItem('ecochain.save.v2.slot1', '{broken');
    const recovered = loadSlot('slot1');
    expect(recovered?.fromBackup).toBe(true);
    expect(recovered?.data.savedAt).toBe(2000);
    // listSlots() and loadSlot() must agree: a corrupt primary with a readable
    // backup is still an existing slot, recovered from that backup.
    const recoveredInfo = listSlots().find((slot) => slot.id === 'slot1');
    expect(recoveredInfo?.exists).toBe(true);
    expect(recoveredInfo?.fromBackup).toBe(true);
    expect(recoveredInfo?.savedAt).toBe(2000);
    deleteSlot('slot1');
    expect(loadSlot('slot1')).toBeNull();
    expect(listSlots().find((slot) => slot.id === 'slot1')?.exists).toBe(false);

    // Legacy v1 key migrates transparently into the autosave slot.
    storage.clear();
    const legacy = toLegacyV1Save(sim);
    storage.setItem('ecochain.save.v1', JSON.stringify(legacy));
    const migrated = loadSlot('auto');
    expect(migrated?.fromBackup).toBe(false);
    expect(migrated?.data.version).toBe(1);
    const autoInfo = listSlots().find((slot) => slot.id === 'auto');
    expect(autoInfo?.exists).toBe(true);
    expect(autoInfo?.version).toBe(1);
    expect(autoInfo?.animals).toBe(legacy.animals.length);

    // Legacy backup is the last fallback.
    storage.clear();
    storage.setItem('ecochain.save.v1.backup', JSON.stringify(legacy));
    const legacyBackup = loadSlot('auto');
    expect(legacyBackup?.fromBackup).toBe(true);
    expect(legacyBackup?.data.version).toBe(1);
    deleteSlot('auto');
    expect(loadSlot('auto')).toBeNull();
    expect(listSlots().some((slot) => slot.exists)).toBe(false);
  });
});

// ── 11. Frame-rate independence ─────────────────────────────────────

describe('Expansion frame-rate independence', () => {
  it('produces matching time and populations for the same simulated span in different steps', { timeout: 120_000 }, () => {
    const totalSeconds = TIME.daySeconds * 2;
    const single = new Simulation();
    const chunks = new Simulation();
    const frames = new Simulation();

    single.advanceSimSeconds(totalSeconds);
    for (let elapsed = 0; elapsed < totalSeconds; elapsed += 1) chunks.advanceSimSeconds(1);
    for (let elapsed = 0; elapsed < totalSeconds; elapsed += 0.05) frames.update(0.05);

    expect(chunks.time).toBeCloseTo(single.time, 6);
    expect(frames.time).toBeCloseTo(single.time, 6);
    const base = single.getSpeciesCounts();
    for (const species of SPECIES_ORDER) {
      expect(Math.abs(chunks.getSpeciesCounts()[species] - base[species]), `${species} (1s chunks)`).toBeLessThanOrEqual(2);
      expect(Math.abs(frames.getSpeciesCounts()[species] - base[species]), `${species} (0.05s frames)`).toBeLessThanOrEqual(2);
    }
    expect(Math.abs(chunks.getSnapshot().totalAnimals - single.getSnapshot().totalAnimals)).toBeLessThanOrEqual(3);
    expect(Math.abs(frames.getSnapshot().totalAnimals - single.getSnapshot().totalAnimals)).toBeLessThanOrEqual(3);
  });
});
