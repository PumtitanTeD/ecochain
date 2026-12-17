import { PLANT_CONFIG, SPECIES_CONFIG, isPlantSpecies } from '../game/config';
import { describeDiet, describeHabitat, dietPrey, foodWebLevelLabel, predatorsOf } from '../game/foodweb';
import type { FoodWeb, FoodWebLink, FoodWebLinkKind, FoodWebNode } from '../game/foodweb';
import type { AnimalSpecies, SpeciesId } from '../game/types';
import type { Simulation } from '../game/simulation';
import { icon } from './icons';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_W = 580;
const VIEW_H = 560;
const MARGIN_X = 46;
/** Living counts at or below this get a "rare" ring — never the extinct styling. */
const RARE_LIMIT = 5;

/** Arrowheads point at the species that gains the energy. */
const LINK_STYLE: Record<FoodWebLinkKind, { color: string; dash: string; label: string; hint: string }> = {
  hunt: { color: '#d2603f', dash: '', label: 'Hunts', hint: 'A predator eats another animal' },
  graze: { color: '#6b9f3f', dash: '', label: 'Grazes', hint: 'An animal eats a plant' },
  litter: { color: '#9a6f38', dash: '5 4', label: 'Litter', hint: 'Dead plant matter feeds fungi' },
  nutrient: { color: '#3f8ba3', dash: '3 4', label: 'Nutrients', hint: 'Fungi return fertility to plants' },
};

interface NodePos {
  x: number;
  y: number;
  r: number;
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  return element;
}

function pluralOf(id: SpeciesId): string {
  return SPECIES_CONFIG[id].plural;
}

function textColorFor(hex: string): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.62 ? '#26302a' : '#fffdf4';
}

export class FoodWebView {
  private readonly root: HTMLElement;
  private readonly sim: Simulation;
  private web: FoodWeb;
  private readonly canvas: HTMLDivElement;
  private readonly tooltip: HTMLDivElement;
  private readonly detail: HTMLDivElement;
  private readonly svg: SVGSVGElement;
  private readonly nodeEls = new Map<SpeciesId, SVGGElement>();
  private readonly linkEls: Array<{ el: SVGPathElement; from: SpeciesId; to: SpeciesId }> = [];
  private readonly positions = new Map<SpeciesId, NodePos>();
  private readonly neighbors = new Map<SpeciesId, Set<SpeciesId>>();
  private selected: SpeciesId | null = null;
  private hovered: SpeciesId | null = null;

  constructor(root: HTMLElement, sim: Simulation) {
    this.root = root;
    this.sim = sim;
    this.web = sim.getFoodWeb();
    this.root.classList.add('fw-root');
    this.root.replaceChildren();

    const layout = document.createElement('div');
    layout.className = 'fw-layout';

    this.canvas = document.createElement('div');
    this.canvas.className = 'fw-canvas';

    this.svg = svgEl('svg', {
      viewBox: `0 0 ${VIEW_W} ${VIEW_H}`,
      preserveAspectRatio: 'xMidYMid meet',
      role: 'group',
      'aria-label': 'Food web of the island. Arrows point from food to the species that eats it.',
    });
    this.svg.classList.add('fw-svg');
    this.svg.setAttribute('width', '100%');

    this.tooltip = document.createElement('div');
    this.tooltip.className = 'fw-tooltip';
    this.tooltip.hidden = true;

    this.canvas.append(this.svg, this.tooltip);

    const side = document.createElement('aside');
    side.className = 'fw-side';

    const legend = document.createElement('div');
    legend.className = 'fw-legend';
    legend.setAttribute('role', 'group');
    legend.setAttribute('aria-label', 'Link legend');
    for (const kind of Object.keys(LINK_STYLE) as FoodWebLinkKind[]) {
      const style = LINK_STYLE[kind];
      const item = document.createElement('span');
      item.className = 'fw-legend-item';
      item.title = style.hint;
      const sample = document.createElement('i');
      sample.className = `fw-legend-line fw-legend-${kind}`;
      const label = document.createElement('span');
      label.textContent = style.label;
      item.append(sample, label);
      legend.append(item);
    }
    const rareItem = document.createElement('span');
    rareItem.className = 'fw-legend-item';
    rareItem.title = 'A dashed ring marks a species with five or fewer living members. Full colour still means alive.';
    const rareSwatch = document.createElement('i');
    rareSwatch.className = 'fw-legend-rare';
    const rareLabel = document.createElement('span');
    rareLabel.textContent = `Rare (≤${RARE_LIMIT})`;
    rareItem.append(rareSwatch, rareLabel);
    legend.append(rareItem);
    const sizeNote = document.createElement('p');
    sizeNote.className = 'fw-note';
    sizeNote.textContent =
      'Node size follows the living count; a dashed ring marks a rare species. Only a count of zero greys a node out. Arrows point at the species that gains the energy.';

    this.detail = document.createElement('div');
    this.detail.className = 'fw-detail';
    this.detail.setAttribute('aria-live', 'polite');

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'fw-detail-clear';
    closeButton.textContent = 'Clear selection';
    closeButton.hidden = true;
    closeButton.addEventListener('click', () => this.select(null));

    side.append(legend, sizeNote, this.detail, closeButton);
    layout.append(this.canvas, side);
    this.root.append(layout);
    this.clearButton = closeButton;

    this.render();
    this.renderDetail(null);
  }

  private readonly clearButton: HTMLButtonElement;

  /** Rebuilds the diagram from the current island counts. */
  refresh(): void {
    this.web = this.sim.getFoodWeb();
    this.render();
    this.renderDetail(this.selected && this.findNode(this.selected) ? this.selected : null);
  }

  private findNode(id: SpeciesId): FoodWebNode | undefined {
    return this.web.nodes.find((node) => node.id === id);
  }

  private buildPositions(): void {
    this.positions.clear();
    const nodes = this.web.nodes;
    const maxCount = Math.max(1, ...nodes.map((node) => node.count));
    const radiusFor = (count: number): number => {
      if (count <= 0) return 9;
      const ratio = Math.log1p(count) / Math.log1p(maxCount);
      return 9 + 19 * Math.pow(ratio, 0.9);
    };
    const rowX = (count: number, index: number): number => {
      if (count <= 1) return VIEW_W / 2;
      const left = MARGIN_X;
      const right = VIEW_W - MARGIN_X;
      return left + ((right - left) * index) / (count - 1);
    };

    const isDecomposer = (node: FoodWebNode): boolean => node.roleLabel === 'Decomposer';
    const producers = nodes.filter((node) => node.trophicLevel === 0 && !isDecomposer(node));
    const decomposers = nodes.filter((node) => isDecomposer(node));
    const primary = nodes.filter((node) => node.trophicLevel === 1);
    const secondary = nodes.filter((node) => node.trophicLevel === 2);
    const apex = nodes.filter((node) => node.trophicLevel >= 3);

    const place = (list: FoodWebNode[], y: number): void => {
      list.forEach((node, index) => {
        this.positions.set(node.id, { x: rowX(list.length, index), y, r: radiusFor(node.count) });
      });
    };
    // Producers and decomposers share the bottom shelf so labels never clip.
    place([...producers, ...decomposers], 484);
    place(primary, 368);
    place(secondary, 244);
    place(apex, 118);
  }

  private buildNeighbors(): void {
    this.neighbors.clear();
    for (const node of this.web.nodes) this.neighbors.set(node.id, new Set());
    for (const link of this.web.links) {
      this.neighbors.get(link.from)?.add(link.to);
      this.neighbors.get(link.to)?.add(link.from);
    }
  }

  private render(): void {
    this.nodeEls.clear();
    this.linkEls.length = 0;
    this.svg.replaceChildren();
    this.buildPositions();
    this.buildNeighbors();

    const defs = svgEl('defs');
    for (const kind of Object.keys(LINK_STYLE) as FoodWebLinkKind[]) {
      const marker = svgEl('marker', {
        id: `fw-arrow-${kind}`,
        viewBox: '0 0 10 10',
        refX: 9,
        refY: 5,
        markerWidth: 6,
        markerHeight: 6,
        orient: 'auto-start-reverse',
        markerUnits: 'strokeWidth',
      });
      const arrow = svgEl('path', { d: 'M0 0 10 5 0 10Z', fill: LINK_STYLE[kind].color });
      marker.append(arrow);
      defs.append(marker);
    }
    this.svg.append(defs);

    const linkLayer = svgEl('g', { class: 'fw-links' });
    for (const link of this.web.links) {
      const path = this.linkPath(link);
      if (!path) continue;
      const style = LINK_STYLE[link.kind];
      const el = svgEl('path', {
        d: path,
        class: `fw-link fw-link-${link.kind}`,
        stroke: style.color,
        'marker-end': `url(#fw-arrow-${link.kind})`,
      });
      if (style.dash) el.setAttribute('stroke-dasharray', style.dash);
      el.dataset.from = link.from;
      el.dataset.to = link.to;
      linkLayer.append(el);
      this.linkEls.push({ el, from: link.from, to: link.to });
    }
    this.svg.append(linkLayer);

    const nodeLayer = svgEl('g', { class: 'fw-nodes' });
    for (const node of this.web.nodes) {
      const pos = this.positions.get(node.id);
      if (!pos) continue;
      const rare = node.count > 0 && node.count <= RARE_LIMIT;
      const group = svgEl('g', {
        class: `fw-node fw-node-${node.type}${node.extinct ? ' is-extinct' : ''}${rare ? ' is-rare' : ''}`,
        transform: `translate(${pos.x.toFixed(2)} ${pos.y.toFixed(2)})`,
        tabindex: 0,
        role: 'button',
        'aria-label': `${node.label}, ${node.extinct ? 'extinct on this island' : `${node.count} living${rare ? ', rare' : ''}`}, ${node.roleLabel}, ${foodWebLevelLabel(node.trophicLevel)}`,
      });
      group.dataset.species = node.id;

      const halo = svgEl('circle', { class: 'fw-node-halo', r: pos.r + 12, fill: node.color, 'fill-opacity': 0.14 });
      const rareRing = rare
        ? svgEl('circle', {
            class: 'fw-node-rare',
            r: pos.r + 5,
            fill: 'none',
            stroke: SPECIES_CONFIG[node.id].darkColor,
          })
        : null;
      const dot = svgEl('circle', {
        class: 'fw-node-dot',
        r: pos.r,
        fill: node.extinct ? '#d3cec3' : node.color,
        stroke: node.extinct ? '#9d978b' : SPECIES_CONFIG[node.id].darkColor,
      });
      if (node.extinct) dot.setAttribute('stroke-dasharray', '3 3');

      const count = svgEl('text', {
        class: 'fw-node-count',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        y: 0,
        fill: node.extinct ? '#6f6a61' : textColorFor(node.color),
        'font-size': Math.max(8, Math.min(13, pos.r * 0.6)).toFixed(1),
      });
      count.textContent = String(node.count);

      const label = svgEl('text', {
        class: 'fw-node-label',
        'text-anchor': 'middle',
        y: pos.r + 13,
      });
      label.textContent = node.label;

      const status = svgEl('text', { class: 'fw-node-status', 'text-anchor': 'middle', y: pos.r + 24 });
      status.textContent = node.extinct ? 'extinct' : node.roleLabel;

      group.append(halo);
      if (rareRing) group.append(rareRing);
      group.append(dot, count, label, status);
      group.addEventListener('pointerenter', () => this.hover(node.id));
      group.addEventListener('pointermove', (event) => this.placeTooltipAtPointer(node.id, event));
      group.addEventListener('pointerleave', () => this.hover(null));
      group.addEventListener('focus', () => this.hover(node.id));
      group.addEventListener('blur', () => this.hover(null));
      group.addEventListener('click', (event) => {
        event.preventDefault();
        this.select(node.id);
      });
      group.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this.select(node.id);
        }
      });

      nodeLayer.append(group);
      this.nodeEls.set(node.id, group);
    }
    this.svg.append(nodeLayer);
    this.applyHighlight();
  }

  private linkPath(link: FoodWebLink): string | null {
    const from = this.positions.get(link.from);
    const to = this.positions.get(link.to);
    if (!from || !to) return null;
    const sameRow = Math.abs(from.y - to.y) < 26;
    if (sameRow) {
      // Same shelf (producers + fungi): bow below for litter, above for nutrients.
      const bend = link.kind === 'nutrient' ? -78 : 58;
      return `M${from.x.toFixed(1)} ${from.y.toFixed(1)} C${from.x.toFixed(1)} ${(from.y + bend).toFixed(1)} ${to.x.toFixed(1)} ${(to.y + bend).toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
    }
    const midY = (from.y + to.y) / 2;
    return `M${from.x.toFixed(1)} ${from.y.toFixed(1)} C${from.x.toFixed(1)} ${midY.toFixed(1)} ${to.x.toFixed(1)} ${midY.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
  }

  private hover(id: SpeciesId | null): void {
    this.hovered = id;
    this.applyHighlight();
    if (!id) {
      this.tooltip.hidden = true;
      return;
    }
    const node = this.findNode(id);
    if (node) this.placeTooltipAtNode(node);
  }

  /** Maps viewBox coordinates to canvas pixels, honouring the SVG letterboxing. */
  private projectPoint(x: number, y: number): { left: number; top: number } {
    const canvasRect = this.canvas.getBoundingClientRect();
    const svgRect = this.svg.getBoundingClientRect();
    const scale = Math.min(svgRect.width / VIEW_W, svgRect.height / VIEW_H) || 1;
    const offsetX = (svgRect.width - VIEW_W * scale) / 2;
    const offsetY = (svgRect.height - VIEW_H * scale) / 2;
    return {
      left: svgRect.left - canvasRect.left + offsetX + x * scale,
      top: svgRect.top - canvasRect.top + offsetY + y * scale,
    };
  }

  private placeTooltipAtNode(node: FoodWebNode): void {
    const pos = this.positions.get(node.id);
    if (!pos) return;
    const point = this.projectPoint(pos.x, pos.y - pos.r - 6);
    this.writeTooltip(node, point.left, point.top);
  }

  private placeTooltipAtPointer(id: SpeciesId, event: PointerEvent): void {
    const node = this.findNode(id);
    if (!node) return;
    const canvasRect = this.canvas.getBoundingClientRect();
    this.writeTooltip(node, event.clientX - canvasRect.left, event.clientY - canvasRect.top);
  }

  private writeTooltip(node: FoodWebNode, left: number, top: number): void {
    const rect = this.canvas.getBoundingClientRect();
    this.tooltip.replaceChildren();
    const title = document.createElement('strong');
    title.textContent = node.label;
    const meta = document.createElement('span');
    meta.textContent = node.extinct ? 'Extinct on this island' : `${node.count} living · ${node.roleLabel}`;
    const hint = document.createElement('em');
    hint.textContent = 'Click to pin this species';
    this.tooltip.append(title, meta, hint);
    this.tooltip.hidden = false;
    const width = this.tooltip.offsetWidth || 140;
    const height = this.tooltip.offsetHeight || 60;
    const x = Math.max(6, Math.min(rect.width - width - 6, left - width / 2));
    const y = Math.max(6, Math.min(rect.height - height - 6, top - height - 10));
    this.tooltip.style.left = `${x}px`;
    this.tooltip.style.top = `${y}px`;
  }

  private applyHighlight(): void {
    const focus = this.hovered ?? this.selected;
    const related = focus ? this.neighbors.get(focus) ?? new Set<SpeciesId>() : null;
    for (const entry of this.linkEls) {
      const hot = Boolean(focus) && (entry.from === focus || entry.to === focus);
      entry.el.classList.toggle('is-hot', hot);
      entry.el.classList.toggle('is-dim', Boolean(related) && !hot);
    }
    for (const [id, el] of this.nodeEls) {
      const hot = id === focus;
      const near = !hot && Boolean(focus) && Boolean(related?.has(id));
      el.classList.toggle('is-hot', hot);
      // Nodes are never faded: only extinct (count 0) nodes look muted, so a
      // rare predator still reads as a living species.
      el.classList.toggle('is-near', near);
    }
  }

  private select(id: SpeciesId | null): void {
    this.selected = id;
    this.renderDetail(id);
    this.applyHighlight();
    if (id) {
      const el = this.nodeEls.get(id);
      el?.classList.add('is-selected');
      for (const [other, node] of this.nodeEls) node.classList.toggle('is-selected', other === id);
    } else {
      for (const node of this.nodeEls.values()) node.classList.remove('is-selected');
    }
  }

  private renderDetail(id: SpeciesId | null): void {
    this.detail.replaceChildren();
    this.clearButton.hidden = !id;
    if (!id) {
      const empty = document.createElement('div');
      empty.className = 'fw-detail-empty';
      empty.innerHTML = `${icon('foodweb')}<p>Hover a node to trace its links. Select a species to pin its role, diet and predators here.</p>`;
      this.detail.append(empty);
      return;
    }
    const node = this.findNode(id);
    if (!node) return;
    const plant = isPlantSpecies(id);

    const head = document.createElement('div');
    head.className = 'fw-detail-head';
    const dot = document.createElement('span');
    dot.className = 'fw-detail-dot';
    dot.style.background = node.color;
    dot.style.borderColor = SPECIES_CONFIG[id].darkColor;
    const headCopy = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = node.label;
    const role = document.createElement('small');
    role.textContent = `${node.roleLabel} · ${foodWebLevelLabel(node.trophicLevel)}`;
    headCopy.append(title, role);
    head.append(dot, headCopy);

    const countRow = document.createElement('div');
    countRow.className = 'fw-detail-count';
    const countValue = document.createElement('strong');
    countValue.textContent = String(node.count);
    const countLabel = document.createElement('span');
    countLabel.textContent = node.extinct ? 'none left on the island' : 'living now';
    countRow.append(countValue, countLabel);
    if (node.extinct) {
      const extinct = document.createElement('em');
      extinct.className = 'fw-detail-extinct';
      extinct.textContent = 'Extinct here';
      countRow.append(extinct);
    }

    const list = document.createElement('dl');
    list.className = 'fw-detail-list';
    const addRow = (term: string, value: string): void => {
      const dt = document.createElement('dt');
      dt.textContent = term;
      const dd = document.createElement('dd');
      dd.textContent = value;
      list.append(dt, dd);
    };
    addRow('Diet', describeDiet(id));
    addRow('Habitat', describeHabitat(id));

    if (!plant) {
      const prey = dietPrey(id as AnimalSpecies);
      if (prey.length > 0) addRow('Prey', prey.map((other) => pluralOf(other)).join(', '));
    }

    const predators = plant
      ? this.web.links
          .filter((link) => link.kind === 'graze' && link.to === id)
          .map((link) => link.from)
      : [...predatorsOf(id as AnimalSpecies)];
    const uniquePredators = Array.from(new Set(predators));
    addRow('Eaten by', uniquePredators.length ? uniquePredators.map((other) => pluralOf(other)).join(', ') : 'Nothing on this island');

    if (plant && PLANT_CONFIG[id as keyof typeof PLANT_CONFIG]?.role === 'decomposer') {
      const litterFrom = this.web.links
        .filter((link) => link.kind === 'litter' && link.to === id)
        .map((link) => pluralOf(link.from));
      addRow('Feeds on', `Litter from ${litterFrom.join(', ')}`);
    }

    const links = this.web.links.filter((link) => link.from === id || link.to === id);
    const counts = new Map<FoodWebLinkKind, number>();
    for (const link of links) counts.set(link.kind, (counts.get(link.kind) ?? 0) + 1);
    const linkSummary = (Object.keys(LINK_STYLE) as FoodWebLinkKind[])
      .map((kind) => `${counts.get(kind) ?? 0} ${LINK_STYLE[kind].label.toLowerCase()}`)
      .filter((part) => !part.startsWith('0 '))
      .join(' · ');
    addRow('Links', linkSummary || 'Isolated in the web');

    if (node.extinct) {
      const note = document.createElement('p');
      note.className = 'fw-detail-note';
      note.textContent = 'With no living members this species drops out of the feeding web. The links above are what it would restore.';
      this.detail.append(head, countRow, list, note);
      return;
    }
    this.detail.append(head, countRow, list);
  }
}
