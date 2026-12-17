import { SPECIES_CONFIG, SPECIES_ORDER, isPlantSpecies } from '../game/config';
import type { HistoryPoint, SpeciesId } from '../game/types';

export type ChartMode = 'animals' | 'plants' | 'both';
export type SeriesGroup = 'animals' | 'plants';

export interface ChartSeries {
  id: SpeciesId;
  label: string;
  color: string;
  group: SeriesGroup;
  visible: boolean;
}

/**
 * Line colours are deliberately darker than the species swatches: the chart
 * lives on a cream panel, so pale species tints would wash out.
 */
const CHART_COLORS: Record<SpeciesId, string> = {
  grass: '#5f9e37',
  bush: '#218a52',
  tree: '#14513a',
  mushroom: '#b5603c',
  rabbit: '#c39a55',
  deer: '#a06c34',
  wolf: '#5e7183',
  elephant: '#7b8a9c',
  tiger: '#d4711c',
  bear: '#6b4227',
  snake: '#6a9a3c',
  crocodile: '#37705a',
  seedbird: '#d0a41f',
  hawk: '#a36a31',
};

const SERIES: Array<Omit<ChartSeries, 'visible'>> = SPECIES_ORDER.map((id) => ({
  id,
  label: SPECIES_CONFIG[id].plural,
  color: CHART_COLORS[id],
  group: isPlantSpecies(id) ? 'plants' : 'animals',
}));

const MODE_GROUPS: Record<ChartMode, SeriesGroup[]> = {
  animals: ['animals'],
  plants: ['plants'],
  both: ['animals', 'plants'],
};

const AXIS_STEPS = [1, 2, 5, 10, 15, 20, 25, 50, 75, 100, 150, 200, 250, 300, 500, 750, 1000];

/** Picks an axis maximum whose four gridlines always land on whole numbers. */
function axisMax(value: number): number {
  for (const step of AXIS_STEPS) {
    if (step * 4 >= value) return step * 4;
  }
  return Math.ceil(value / 4) * 4;
}

function hexAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export class PopulationChart {
  private readonly canvas: HTMLCanvasElement;
  private readonly tooltip: HTMLElement;
  private readonly onChange: (() => void) | null;
  private ctx: CanvasRenderingContext2D | null;
  private mode: ChartMode = 'animals';
  private data: HistoryPoint[] = [];
  private hidden = new Set<SpeciesId>();
  private hoverIndex: number | null = null;
  private width = 0;
  private height = 0;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, tooltip: HTMLElement, onChange: (() => void) | null = null) {
    this.canvas = canvas;
    this.tooltip = tooltip;
    this.onChange = onChange;
    this.ctx = canvas.getContext('2d');
    canvas.addEventListener('pointermove', (event) => this.handlePointerMove(event));
    canvas.addEventListener('pointerdown', (event) => this.handlePointerMove(event));
    canvas.addEventListener('pointerleave', () => {
      this.hoverIndex = null;
      this.tooltip.hidden = true;
      this.draw(this.data);
    });
  }

  setMode(mode: ChartMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.hoverIndex = null;
    this.tooltip.hidden = true;
    this.draw(this.data);
    this.onChange?.();
  }

  getMode(): ChartMode {
    return this.mode;
  }

  getSeries(): ChartSeries[] {
    return SERIES.map((series) => ({ ...series, visible: !this.hidden.has(series.id) }));
  }

  /** Series currently drawn, in legend order. */
  private activeSeries(): Array<Omit<ChartSeries, 'visible'>> {
    const groups = MODE_GROUPS[this.mode];
    return SERIES.filter((series) => groups.includes(series.group) && !this.hidden.has(series.id));
  }

  toggleSeries(id: SpeciesId): void {
    const series = SERIES.find((item) => item.id === id);
    if (!series) return;
    if (MODE_GROUPS[this.mode].includes(series.group)) {
      const sameGroup = SERIES.filter((item) => item.group === series.group && !this.hidden.has(item.id));
      const isHidden = this.hidden.has(id);
      if (!isHidden && sameGroup.length <= 1) return;
      if (isHidden) this.hidden.delete(id);
      else this.hidden.add(id);
    } else {
      if (this.hidden.has(id)) this.hidden.delete(id);
      else this.hidden.add(id);
    }
    this.draw(this.data);
    this.onChange?.();
  }

  private padding(): { left: number; right: number; top: number; bottom: number } {
    return this.mode === 'both'
      ? { left: 38, right: 38, top: 24, bottom: 20 }
      : { left: 34, right: 12, top: 16, bottom: 20 };
  }

  draw(history: HistoryPoint[]): void {
    this.data = history;
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(100, Math.round(rect.width));
    const height = Math.max(80, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.width !== width || this.height !== height || this.dpr !== dpr) {
      this.width = width;
      this.height = height;
      this.dpr = dpr;
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
    }
    if (!this.ctx) return;
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const padding = this.padding();
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;
    if (chartW < 20 || chartH < 20) return;

    const points = this.data.slice(-160);
    const series = this.activeSeries();
    const animalSeries = series.filter((item) => item.group === 'animals');
    const plantSeries = series.filter((item) => item.group === 'plants');
    const dual = this.mode === 'both';
    const leftSeries = dual ? animalSeries : series;
    const rightSeries = dual ? plantSeries : [];

    const leftMax = axisMax(
      Math.max(
        4,
        ...points.flatMap((point) => leftSeries.map((item) => point[item.id] as number)),
      ),
    );
    const rightMax = rightSeries.length
      ? axisMax(
          Math.max(
            4,
            ...points.flatMap((point) => rightSeries.map((item) => point[item.id] as number)),
          ),
        )
      : 0;

    ctx.save();
    ctx.translate(padding.left, padding.top);

    // Horizontal guides with a scale per side.
    ctx.font = '500 9px "Segoe UI", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i += 1) {
      const y = chartH - (i / 4) * chartH;
      ctx.strokeStyle = i === 0 ? 'rgba(45, 77, 66, 0.16)' : 'rgba(45, 77, 66, 0.07)';
      ctx.lineWidth = i === 0 ? 1.2 : 1;
      ctx.setLineDash(i === 0 ? [] : [2, 4]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(chartW, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(44, 73, 62, 0.5)';
      ctx.fillText(String(Math.round((i / 4) * leftMax)), -7, y);
      if (rightMax > 0) {
        ctx.textAlign = 'left';
        ctx.fillStyle = 'rgba(53, 106, 68, 0.62)';
        ctx.fillText(String(Math.round((i / 4) * rightMax)), chartW + 7, y);
      }
    }

    if (dual) {
      ctx.font = '700 8px "Segoe UI", system-ui, sans-serif';
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(44, 73, 62, 0.55)';
      ctx.fillText('ANIMALS', 0, -12);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(53, 106, 68, 0.72)';
      ctx.fillText('PLANTS', chartW, -12);
    }

    if (points.length === 0) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(44, 73, 62, 0.48)';
      ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('The story is just beginning…', chartW / 2, chartH / 2);
      ctx.restore();
      return;
    }

    if (series.length === 0) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(44, 73, 62, 0.48)';
      ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('Every series is hidden — tap a legend chip.', chartW / 2, chartH / 2);
      ctx.restore();
      return;
    }

    const startTime = points[0]?.time ?? 0;
    const endTime = points[points.length - 1]?.time ?? startTime;
    const span = Math.max(0.01, endTime - startTime);
    const xFor = (point: HistoryPoint): number => ((point.time - startTime) / span) * chartW;
    const yFor = (value: number, group: SeriesGroup): number => {
      const max = group === 'plants' && dual ? rightMax : leftMax;
      return chartH - (value / Math.max(1, max)) * chartH;
    };

    // X axis labels
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(44, 73, 62, 0.46)';
    ctx.font = '500 9px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Day ${points[0]?.day ?? 1}`, 0, chartH + 5);
    if (points.length > 1) {
      ctx.textAlign = 'right';
      ctx.fillText(`Day ${points[points.length - 1]?.day ?? 1}`, chartW, chartH + 5);
    } else {
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(44, 73, 62, 0.3)';
      ctx.fillText('collecting data', chartW, chartH + 5);
    }

    for (const item of series) {
      const values = points.map((point) => point[item.id] as number);
      const highlightFill = item.group === 'animals' && item.id === 'wolf';
      if (highlightFill) {
        const gradient = ctx.createLinearGradient(0, 0, 0, chartH);
        gradient.addColorStop(0, hexAlpha(item.color, 0.14));
        gradient.addColorStop(1, hexAlpha(item.color, 0));
        ctx.fillStyle = gradient;
        ctx.beginPath();
        points.forEach((point, index) => {
          const x = xFor(point);
          const y = yFor(values[index] ?? 0, item.group);
          if (index === 0) ctx.moveTo(x, y);
          else {
            const prev = points[index - 1] as HistoryPoint;
            const prevValue = values[index - 1] ?? 0;
            const midX = (xFor(prev) + x) / 2;
            ctx.bezierCurveTo(midX, yFor(prevValue, item.group), midX, y, x, y);
          }
        });
        ctx.lineTo(chartW, chartH);
        ctx.lineTo(0, chartH);
        ctx.closePath();
        ctx.fill();
      }

      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.group === 'plants' ? 1.9 : 2.1;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      points.forEach((point, index) => {
        const x = xFor(point);
        const y = yFor(values[index] ?? 0, item.group);
        if (index === 0) ctx.moveTo(x, y);
        else {
          const prev = points[index - 1] as HistoryPoint;
          const prevValue = values[index - 1] ?? 0;
          const midX = (xFor(prev) + x) / 2;
          ctx.bezierCurveTo(midX, yFor(prevValue, item.group), midX, y, x, y);
        }
      });
      ctx.stroke();

      const last = points[points.length - 1];
      if (last) {
        const x = xFor(last);
        const y = yFor(last[item.id] as number, item.group);
        ctx.fillStyle = '#fbf7e9';
        ctx.beginPath();
        ctx.arc(x, y, 3.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = item.color;
        ctx.beginPath();
        ctx.arc(x, y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (this.hoverIndex !== null) {
      const point = points[Math.min(this.hoverIndex, points.length - 1)];
      if (point) {
        const x = xFor(point);
        ctx.strokeStyle = 'rgba(39, 74, 62, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, chartH);
        ctx.stroke();
        for (const item of series) {
          const y = yFor(point[item.id] as number, item.group);
          ctx.fillStyle = '#fffdf4';
          ctx.beginPath();
          ctx.arc(x, y, 3.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = item.color;
          ctx.beginPath();
          ctx.arc(x, y, 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  private handlePointerMove(event: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    const points = this.data.slice(-160);
    if (points.length === 0) return;
    const padding = this.padding();
    const chartW = Math.max(20, rect.width - padding.left - padding.right);
    const x = event.clientX - rect.left - padding.left;
    if (x < 0 || x > chartW) {
      this.hoverIndex = null;
      this.tooltip.hidden = true;
      this.draw(this.data);
      return;
    }
    const startTime = points[0]?.time ?? 0;
    const endTime = points[points.length - 1]?.time ?? startTime;
    const span = Math.max(0.01, endTime - startTime);
    let closest = 0;
    let closestDistance = Infinity;
    points.forEach((point, index) => {
      const px = ((point.time - startTime) / span) * chartW;
      const distance = Math.abs(px - x);
      if (distance < closestDistance) {
        closestDistance = distance;
        closest = index;
      }
    });
    this.hoverIndex = closest;
    this.draw(this.data);
    const point = points[closest];
    if (!point) return;
    const series = this.activeSeries();
    const title = document.createElement('strong');
    title.textContent = `Day ${point.day}`;
    const list = document.createElement('div');
    list.className = `chart-tooltip-rows${series.length > 6 ? ' dense' : ''}`;
    for (const item of series) {
      const row = document.createElement('span');
      const dot = document.createElement('i');
      dot.style.background = item.color;
      const label = document.createElement('em');
      label.textContent = item.label;
      const value = document.createElement('b');
      value.textContent = String(point[item.id]);
      row.append(dot, label, value);
      list.append(row);
    }
    this.tooltip.replaceChildren(title, list);
    this.tooltip.hidden = false;
    const pointerX = event.clientX - rect.left;
    const tipWidth = this.tooltip.offsetWidth || 120;
    const left = Math.min(rect.width - tipWidth - 4, Math.max(4, pointerX - tipWidth / 2));
    this.tooltip.style.left = `${left}px`;
    this.tooltip.style.top = '8px';
  }
}
