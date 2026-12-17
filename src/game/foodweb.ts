import { ANIMAL_CONFIG, ANIMAL_SPECIES, PLANT_CONFIG, PLANT_SPECIES } from './config';
import type { AnimalSpecies, PlantSpecies, SpeciesId } from './types';

export type FoodWebLinkKind = 'hunt' | 'graze' | 'litter' | 'nutrient';

export interface FoodWebNode {
  id: SpeciesId;
  label: string;
  type: 'plant' | 'animal';
  /** 0 producers/decomposers, 1 herbivores, 2 omnivores/mesopredators, 3 apex. */
  trophicLevel: number;
  roleLabel: string;
  count: number;
  color: string;
  accent: string;
  habitats: string;
  extinct: boolean;
}

export interface FoodWebLink {
  from: SpeciesId;
  to: SpeciesId;
  kind: FoodWebLinkKind;
  /** 0..1 visual weight. */
  weight: number;
  label: string;
}

export interface FoodWeb {
  nodes: FoodWebNode[];
  links: FoodWebLink[];
  /** Species with no incoming predation links. */
  apex: SpeciesId[];
  /** Producers and decomposers that anchor the web. */
  producers: SpeciesId[];
}

export function dietPlants(species: AnimalSpecies): PlantSpecies[] {
  return [...ANIMAL_CONFIG[species].preferredFood];
}

export function dietPrey(species: AnimalSpecies): AnimalSpecies[] {
  return [...ANIMAL_CONFIG[species].canHunt];
}

/** Predators that list `prey` in their canHunt table. */
export function predatorsOf(prey: AnimalSpecies): AnimalSpecies[] {
  return ANIMAL_SPECIES.filter((predator) => ANIMAL_CONFIG[predator].canHunt.includes(prey));
}

export function describeDiet(species: SpeciesId): string {
  if (PLANT_SPECIES.includes(species as PlantSpecies)) {
    const cfg = PLANT_CONFIG[species as PlantSpecies];
    return cfg.role === 'decomposer'
      ? 'Dead organic matter and litter'
      : `Sunlight, water, soil nutrients (${cfg.habitats.join(', ')})`;
  }
  const cfg = ANIMAL_CONFIG[species as AnimalSpecies];
  const plants = cfg.preferredFood.map((id) => PLANT_CONFIG[id].label.toLowerCase());
  const prey = cfg.canHunt.map((id) => ANIMAL_CONFIG[id].label.toLowerCase());
  const parts: string[] = [];
  if (plants.length > 0) parts.push(plants.join(', '));
  if (prey.length > 0) parts.push(prey.join(', '));
  if (parts.length === 0) return 'Nothing — a decomposer of the soil food web';
  return parts.join(' · ');
}

export function describeHabitat(species: SpeciesId): string {
  const cfg = PLANT_CONFIG[species as PlantSpecies] ?? ANIMAL_CONFIG[species as AnimalSpecies];
  return cfg.habitats.map((biome) => biome.charAt(0).toUpperCase() + biome.slice(1)).join(', ');
}

/**
 * Builds a live food web from current counts. The web is derived from the same
 * config tables the simulation uses, so it cannot drift away from behaviour.
 */
export function buildFoodWeb(counts: Record<SpeciesId, number>): FoodWeb {
  const nodes: FoodWebNode[] = [];
  for (const id of PLANT_SPECIES) {
    const cfg = PLANT_CONFIG[id];
    nodes.push({
      id,
      label: cfg.label,
      type: 'plant',
      trophicLevel: 0,
      roleLabel: cfg.role === 'decomposer' ? 'Decomposer' : 'Producer',
      count: counts[id] ?? 0,
      color: cfg.color,
      accent: cfg.accent,
      habitats: describeHabitat(id),
      extinct: (counts[id] ?? 0) === 0,
    });
  }
  for (const id of ANIMAL_SPECIES) {
    const cfg = ANIMAL_CONFIG[id];
    nodes.push({
      id,
      label: cfg.label,
      type: 'animal',
      trophicLevel: cfg.trophicLevel,
      roleLabel: cfg.categoryLabel,
      count: counts[id] ?? 0,
      color: cfg.color,
      accent: cfg.accent,
      habitats: describeHabitat(id),
      extinct: (counts[id] ?? 0) === 0,
    });
  }

  const links: FoodWebLink[] = [];
  for (const id of ANIMAL_SPECIES) {
    const cfg = ANIMAL_CONFIG[id];
    for (const plant of cfg.preferredFood) {
      links.push({
        from: id,
        to: plant,
        kind: 'graze',
        weight: 0.55,
        label: `${cfg.label} grazes ${PLANT_CONFIG[plant].label.toLowerCase()}`,
      });
    }
    for (const prey of cfg.canHunt) {
      links.push({
        from: id,
        to: prey,
        kind: 'hunt',
        weight: 1,
        label: `${cfg.label} hunts ${ANIMAL_CONFIG[prey].label.toLowerCase()}`,
      });
    }
  }
  for (const plant of PLANT_SPECIES) {
    if (PLANT_CONFIG[plant].role === 'decomposer') continue;
    links.push({
      from: plant,
      to: 'mushroom',
      kind: 'litter',
      weight: 0.28,
      label: `${PLANT_CONFIG[plant].label} litter feeds fungi`,
    });
  }
  for (const plant of PLANT_SPECIES) {
    if (PLANT_CONFIG[plant].role === 'decomposer') continue;
    links.push({
      from: 'mushroom',
      to: plant,
      kind: 'nutrient',
      weight: 0.22,
      label: 'Fungi release nutrients to plants',
    });
  }

  const preyIds = new Set<SpeciesId>();
  for (const link of links) {
    if (link.kind === 'hunt') preyIds.add(link.to);
  }
  const apex: SpeciesId[] = ANIMAL_SPECIES.filter((id) => !preyIds.has(id));
  const producers: SpeciesId[] = PLANT_SPECIES.filter((id) => PLANT_CONFIG[id].role === 'producer');

  return { nodes, links, apex, producers };
}

export function foodWebLevelLabel(level: number): string {
  switch (level) {
    case 0:
      return 'Producer / decomposer';
    case 1:
      return 'Primary consumer';
    case 2:
      return 'Secondary consumer';
    default:
      return 'Apex predator';
  }
}
