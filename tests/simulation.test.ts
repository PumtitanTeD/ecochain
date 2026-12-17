import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/game/simulation';
import { TIME } from '../src/game/config';
import { isWaterAt } from '../src/game/world';

function centerLand(sim: Simulation): { x: number; y: number } {
  for (let y = 360; y < 1100; y += 20) {
    for (let x = 420; x < 1600; x += 20) {
      if (sim.world.isPlantableAt(x, y)) return { x, y };
    }
  }
  throw new Error('No land found');
}

describe('IslandWorld', () => {
  it('creates a deterministic island with land, lakes and water', () => {
    const a = new Simulation({ populated: false });
    const b = new Simulation({ populated: false });
    expect(a.world.elevation.length).toBe(b.world.elevation.length);
    expect(a.world.elevation[350]).toBeCloseTo(b.world.elevation[350] ?? 0, 6);
    expect(a.world.plantable.some((value) => value === 1)).toBe(true);
    expect(a.world.water.some((value) => value === 1)).toBe(true);
    expect(a.world.isLandAt(1000, 700)).toBe(true);
    expect(isWaterAt(648, 468)).toBe(true);
    expect(isWaterAt(20, 20)).toBe(true);
  });
});

describe('Ecosystem simulation', () => {
  it('starts with a living, populated island', () => {
    const sim = new Simulation();
    const snapshot = sim.getSnapshot();
    expect(snapshot.counts.grass).toBeGreaterThan(250);
    expect(snapshot.counts.bush).toBeGreaterThan(20);
    expect(snapshot.counts.rabbit).toBeGreaterThan(15);
    expect(snapshot.counts.deer).toBeGreaterThan(5);
    expect(snapshot.counts.wolf).toBeGreaterThan(1);
    expect(snapshot.calendar.dayNumber).toBe(1);
    expect(snapshot.weather).toBe('clear');
  });

  it('grows and spreads plants when conditions are favourable', { timeout: 30_000 }, () => {
    const sim = new Simulation({ populated: false });
    const point = centerLand(sim);
    sim.placeSpecies('grass', point.x, point.y);
    const plant = sim.plants[0];
    expect(plant).toBeDefined();
    if (!plant) return;
    plant.size = 1;
    plant.health = 1;
    plant.cooldown = 0;
    const before = sim.plants.length;
    sim.weather = 'rain';
    for (let i = 0; i < 20; i += 1) sim.advanceSimSeconds(TIME.daySeconds);
    expect(sim.plants.length).toBeGreaterThan(before);
    expect(sim.totals.plantBirths).toBeGreaterThan(0);
  });

  it('lets two nearby, well-fed animals reproduce', { timeout: 30_000 }, () => {
    const sim = new Simulation({ populated: false });
    const point = centerLand(sim);
    sim.placeSpecies('rabbit', point.x, point.y);
    sim.placeSpecies('rabbit', point.x + 24, point.y + 6);
    for (const animal of sim.animals) {
      animal.age = 2;
      animal.energy = 1;
      animal.health = 1;
      animal.reproCooldown = 0;
    }
    const before = sim.animals.length;
    sim.advanceSimSeconds(TIME.daySeconds * 2.5);
    expect(sim.animals.length).toBeGreaterThan(before);
    expect(sim.totals.births).toBeGreaterThan(0);
  });

  it('lets wolves prey on rabbits and records predation', { timeout: 45_000 }, () => {
    const sim = new Simulation({ populated: false });
    const point = centerLand(sim);
    const wolf = sim.placeSpecies('wolf', point.x, point.y);
    expect(wolf.ok).toBe(true);
    for (let i = 0; i < 8; i += 1) sim.placeSpecies('rabbit', point.x + 30 + i * 9, point.y + (i % 2) * 14);
    for (const animal of sim.animals) {
      animal.energy = 0.45;
      animal.health = 0.8;
      animal.reproCooldown = 20;
    }
    sim.advanceSimSeconds(TIME.daySeconds * 3);
    expect(sim.totals.predation).toBeGreaterThan(0);
    expect(sim.totals.deathsBy.predation).toBeGreaterThan(0);
  });

  it('keeps time, weather and populations moving through a longer run', { timeout: 60_000 }, () => {
    const sim = new Simulation();
    const start = sim.getSnapshot();
    sim.setWeather('rain');
    sim.advanceSimSeconds(TIME.daySeconds * 6);
    const end = sim.getSnapshot();
    expect(end.calendar.dayNumber).toBeGreaterThan(start.calendar.dayNumber);
    expect(end.history.length).toBeGreaterThan(start.history.length);
    expect(end.totalAnimals).toBeGreaterThan(0);
    expect(end.events.length).toBeGreaterThan(1);
    expect(sim.moisture[(sim.world.cols * 20 + 30)]).toBeGreaterThan(0);
  });

  it('runs all four disaster systems with ecological consequences', { timeout: 90_000 }, () => {
    const fireSim = new Simulation();
    const fire = fireSim.triggerDisaster('fire');
    expect(fire.ok).toBe(true);
    fireSim.advanceSimSeconds(TIME.daySeconds * 1.2);
    expect(fireSim.scorch.some((value) => value > 0.05)).toBe(true);
    expect(fireSim.totals.plantDeaths).toBeGreaterThan(0);

    const droughtSim = new Simulation();
    const before = droughtSim.getEnvironmentSnapshot().moisture;
    expect(droughtSim.triggerDisaster('drought').ok).toBe(true);
    droughtSim.advanceSimSeconds(TIME.daySeconds * 1.5);
    expect(droughtSim.getEnvironmentSnapshot().moisture).toBeLessThan(before);
    expect(droughtSim.disaster?.type).toBe('drought');
    droughtSim.advanceSimSeconds(TIME.daySeconds * 3);
    expect(droughtSim.totals.plantDeaths).toBeGreaterThan(0);
    expect(droughtSim.plants.length).toBeGreaterThan(0);

    const floodSim = new Simulation();
    expect(floodSim.triggerDisaster('flood').ok).toBe(true);
    floodSim.advanceSimSeconds(TIME.daySeconds * 0.5);
    expect(floodSim.getFloodLevel()).toBeGreaterThan(0.2);
    expect(floodSim.disaster?.type).toBe('flood');
    floodSim.advanceSimSeconds(TIME.daySeconds * 3.5);
    expect(floodSim.totals.deathsBy.flood).toBeGreaterThan(0);

    const diseaseSim = new Simulation();
    const disease = diseaseSim.triggerDisaster('disease');
    expect(disease.ok).toBe(true);
    const infected = diseaseSim.animals.filter((animal) => animal.sick).length;
    expect(infected).toBeGreaterThan(0);
    diseaseSim.advanceSimSeconds(TIME.daySeconds * 0.4);
    expect(diseaseSim.disaster?.type).toBe('disease');
    diseaseSim.advanceSimSeconds(TIME.daySeconds * 3.5);
    expect(diseaseSim.totals.deathsBy.disease).toBeGreaterThan(0);
  });

  it('advances the calendar through months, seasons and years', () => {
    const sim = new Simulation({ populated: false });
    sim.time = TIME.daySeconds * 9.9;
    let calendar = sim.getCalendar();
    expect(calendar.monthIndex).toBe(0);
    expect(calendar.year).toBe(1);
    sim.time = TIME.daySeconds * 10.1;
    calendar = sim.getCalendar();
    expect(calendar.monthIndex).toBe(1);
    expect(calendar.monthName).toBe('Rain');
    expect(calendar.season).toBe('spring');
    sim.time = TIME.daySeconds * 119.9;
    expect(sim.getCalendar().year).toBe(1);
    sim.time = TIME.daySeconds * 120.1;
    calendar = sim.getCalendar();
    expect(calendar.year).toBe(2);
    expect(calendar.monthIndex).toBe(0);
    expect(calendar.dayNumber).toBe(121);
  });

  it('allows adding and removing organisms through sandbox tools', () => {
    const sim = new Simulation({ populated: false });
    const point = centerLand(sim);
    const beforeGrass = sim.plants.filter((plant) => plant.species === 'grass').length;
    const placed = sim.placeSpecies('grass', point.x, point.y);
    expect(placed.ok).toBe(true);
    expect(sim.plants.filter((plant) => plant.species === 'grass').length).toBe(beforeGrass + 1);
    const removed = sim.removeAt(point.x, point.y);
    expect(removed.ok).toBe(true);
    expect(sim.plants.filter((plant) => plant.species === 'grass').length).toBe(beforeGrass);
  });

  it('rejects a second disaster while one is active', () => {
    const sim = new Simulation();
    expect(sim.triggerDisaster('drought').ok).toBe(true);
    const result = sim.triggerDisaster('flood');
    expect(result.ok).toBe(false);
    expect(result.message.length).toBeGreaterThan(0);
  });

  it('serializes and restores the complete simulation', () => {
    const sim = new Simulation();
    sim.setWeather('fog');
    sim.advanceSimSeconds(TIME.daySeconds * 0.8);
    sim.triggerDisaster('disease');
    const saved = sim.serialize(123456789);
    const json = JSON.stringify(saved);
    const clone = new Simulation();
    const ok = clone.restore(JSON.parse(json));
    expect(ok).toBe(true);
    expect(clone.time).toBeCloseTo(sim.time, 6);
    expect(clone.weather).toBe('fog');
    expect(clone.plants.length).toBe(sim.plants.length);
    expect(clone.animals.length).toBe(sim.animals.length);
    expect(clone.history.length).toBe(sim.history.length);
    expect(clone.disaster?.type).toBe('disease');
    expect(clone.totals).toEqual(sim.totals);
    const beforeTime = clone.time;
    clone.advanceSimSeconds(TIME.daySeconds * 0.2);
    expect(clone.time).toBeGreaterThan(beforeTime);
  });

  it('rejects malformed restores without corrupting the fresh island', () => {
    const sim = new Simulation();
    const count = sim.plants.length;
    const ok = sim.restore({ version: 1, time: 2 } as never);
    expect(ok).toBe(false);
    expect(sim.plants.length).toBe(count);
    expect(sim.animals.length).toBeGreaterThan(0);
  });
});
