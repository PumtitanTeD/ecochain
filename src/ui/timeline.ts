import type { EventKind, SimEvent } from '../game/types';
import { eventIcons, icon } from './icons';
import type { IconName } from './icons';

type FilterId = EventKind | 'all';

interface FilterDef {
  id: FilterId;
  label: string;
  short: string;
}

const FILTERS: FilterDef[] = [
  { id: 'all', label: 'Everything', short: 'All' },
  { id: 'birth', label: 'Births', short: 'Birth' },
  { id: 'death', label: 'Deaths', short: 'Death' },
  { id: 'hunt', label: 'Hunts', short: 'Hunt' },
  { id: 'disaster', label: 'Disasters', short: 'Disaster' },
  { id: 'weather', label: 'Weather', short: 'Weather' },
  { id: 'nature', label: 'Nature', short: 'Nature' },
  { id: 'ecology', label: 'Ecology', short: 'Ecology' },
  { id: 'milestone', label: 'Milestones', short: 'Milestone' },
];

const MAX_ROWS = 220;

function timeLabel(event: SimEvent): string {
  const hourFloat = (event.time % 1) * 24;
  const hour = Math.floor(hourFloat) % 24;
  const minute = Math.floor((hourFloat - Math.floor(hourFloat)) * 60);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * Full field-note history grouped by island day, newest first. The list is only
 * rebuilt when the filter changes, and the DOM is capped so a long session
 * cannot bloat the modal.
 */
export class TimelineView {
  private readonly root: HTMLElement;
  private readonly events: SimEvent[];
  private readonly counts = new Map<FilterId, number>();
  private readonly chips = new Map<FilterId, HTMLButtonElement>();
  private readonly list: HTMLDivElement;
  private readonly summary: HTMLParagraphElement;
  private filter: FilterId = 'all';

  constructor(root: HTMLElement, events: SimEvent[]) {
    this.root = root;
    this.events = [...events].sort((a, b) => a.id - b.id);
    this.root.classList.add('timeline-root');
    this.root.replaceChildren();

    this.counts.set('all', this.events.length);
    for (const filter of FILTERS) {
      if (filter.id === 'all') continue;
      this.counts.set(filter.id, this.events.filter((event) => event.kind === filter.id).length);
    }

    const filterBar = document.createElement('div');
    filterBar.className = 'timeline-filters';
    filterBar.setAttribute('role', 'group');
    filterBar.setAttribute('aria-label', 'Filter field notes');
    for (const filter of FILTERS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `timeline-chip${filter.id === 'all' ? ' active' : ''}`;
      button.dataset.filter = filter.id;
      button.setAttribute('aria-pressed', String(filter.id === 'all'));
      const label = document.createElement('span');
      label.textContent = filter.short;
      const count = document.createElement('b');
      count.textContent = String(this.counts.get(filter.id) ?? 0);
      button.append(label, count);
      button.addEventListener('click', () => this.setFilter(filter.id));
      filterBar.append(button);
      this.chips.set(filter.id, button);
    }

    this.summary = document.createElement('p');
    this.summary.className = 'timeline-summary';
    this.list = document.createElement('div');
    this.list.className = 'timeline-list';

    this.root.append(filterBar, this.summary, this.list);
    this.renderList();
  }

  private setFilter(filter: FilterId): void {
    if (this.filter === filter) return;
    this.filter = filter;
    for (const [id, chip] of this.chips) {
      const active = id === filter;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
    }
    this.renderList();
    this.list.scrollTop = 0;
  }

  private filtered(): SimEvent[] {
    const source = this.filter === 'all' ? this.events : this.events.filter((event) => event.kind === this.filter);
    return source;
  }

  private renderList(): void {
    const events = this.filtered();
    const label = FILTERS.find((filter) => filter.id === this.filter)?.label ?? 'Field notes';
    const total = events.length;
    if (total === 0) {
      this.summary.textContent = this.filter === 'all' ? 'No field notes yet.' : `No ${label.toLowerCase()} recorded yet.`;
      const empty = document.createElement('div');
      empty.className = 'timeline-empty';
      empty.innerHTML = `${icon('timeline')}<p>${
        this.filter === 'all'
          ? 'The island has not written its first note. Let time run — births, hunts, weather and milestones all land here.'
          : `Nothing in this category yet. Try another filter, or let the simulation run a little longer.`
      }</p>`;
      this.list.replaceChildren(empty);
      return;
    }

    const shown = events.slice(-MAX_ROWS).reverse();
    this.summary.textContent =
      total > MAX_ROWS
        ? `Newest ${MAX_ROWS} of ${total} notes · grouped by day`
        : `${total} ${total === 1 ? 'note' : 'notes'} · newest first · grouped by day`;

    const byDay = new Map<number, SimEvent[]>();
    for (const event of shown) {
      const bucket = byDay.get(event.day);
      if (bucket) bucket.push(event);
      else byDay.set(event.day, [event]);
    }

    const fragment = document.createDocumentFragment();
    for (const [day, dayEvents] of byDay) {
      const group = document.createElement('section');
      group.className = 'timeline-day';
      const head = document.createElement('h3');
      const dayLabel = document.createElement('span');
      dayLabel.textContent = `Day ${day}`;
      const dayCount = document.createElement('small');
      dayCount.textContent = `${dayEvents.length} ${dayEvents.length === 1 ? 'note' : 'notes'}`;
      head.append(dayLabel, dayCount);
      const items = document.createElement('div');
      items.className = 'timeline-items';
      for (const event of dayEvents) {
        const item = document.createElement('article');
        item.className = `timeline-item timeline-${event.kind}`;
        const iconWrap = document.createElement('span');
        iconWrap.className = 'timeline-icon';
        iconWrap.innerHTML = icon((eventIcons[event.kind] ?? 'nature') as IconName);
        const copy = document.createElement('div');
        const message = document.createElement('p');
        message.textContent = event.message;
        const meta = document.createElement('small');
        meta.textContent = `Day ${event.day} · ${timeLabel(event)} · ${event.kind}`;
        copy.append(message, meta);
        item.append(iconWrap, copy);
        items.append(item);
      }
      group.append(head, items);
      fragment.append(group);
    }
    this.list.replaceChildren(fragment);
  }

  /** Called by the modal when it re-opens; keeps the view a pure renderer. */
  destroy(): void {
    this.root.replaceChildren();
    this.chips.clear();
  }
}
