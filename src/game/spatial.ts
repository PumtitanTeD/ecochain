export interface SpatialItem {
  x: number;
  y: number;
}

export class SpatialHash<T extends SpatialItem> {
  readonly cellSize: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly buckets: T[][];

  constructor(width: number, height: number, cellSize: number) {
    this.cellSize = cellSize;
    this.cols = Math.ceil(width / cellSize) + 1;
    this.rows = Math.ceil(height / cellSize) + 1;
    this.buckets = Array.from({ length: this.cols * this.rows }, () => []);
  }

  clear(): void {
    for (const bucket of this.buckets) bucket.length = 0;
  }

  insert(item: T): void {
    const ix = Math.min(this.cols - 1, Math.max(0, Math.floor(item.x / this.cellSize)));
    const iy = Math.min(this.rows - 1, Math.max(0, Math.floor(item.y / this.cellSize)));
    this.buckets[iy * this.cols + ix]?.push(item);
  }

  query(x: number, y: number, radius: number, out: T[] = []): T[] {
    out.length = 0;
    const minX = Math.max(0, Math.floor((x - radius) / this.cellSize));
    const maxX = Math.min(this.cols - 1, Math.floor((x + radius) / this.cellSize));
    const minY = Math.max(0, Math.floor((y - radius) / this.cellSize));
    const maxY = Math.min(this.rows - 1, Math.floor((y + radius) / this.cellSize));
    const radiusSq = radius * radius;
    for (let iy = minY; iy <= maxY; iy += 1) {
      for (let ix = minX; ix <= maxX; ix += 1) {
        const bucket = this.buckets[iy * this.cols + ix];
        if (!bucket) continue;
        for (const item of bucket) {
          const dx = item.x - x;
          const dy = item.y - y;
          if (dx * dx + dy * dy <= radiusSq) out.push(item);
        }
      }
    }
    return out;
  }
}
