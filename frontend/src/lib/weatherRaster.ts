import type { CanvasSource, Map as MlMap } from "maplibre-gl";
import { type RasterLayout, paintHour, rasterLayout } from "./heatRaster";
import type { Corridor, HeatLayer } from "./types";

/**
 * One weather grid drawn on the map as a GPU-smoothed raster (see heatRaster.ts).
 * Used twice: the coarse nationwide grid and the finer trip-corridor grid on top of it.
 */
export class WeatherRaster {
  private readonly layout: RasterLayout;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private pendingPause = 0;
  private shown: boolean | null = null;

  constructor(
    private readonly map: MlMap,
    readonly id: string,
    readonly grid: Corridor,
    opts: { opacity: number; beforeId?: string; upsample?: number; mask?: (lon: number, lat: number) => boolean },
  ) {
    const { opacity, beforeId, upsample = 1, mask } = opts;
    this.layout = rasterLayout(grid, upsample, mask);
    const canvas = document.createElement("canvas");
    canvas.width = this.layout.width;
    canvas.height = this.layout.height;
    this.ctx = canvas.getContext("2d")!;
    this.image = this.ctx.createImageData(this.layout.width, this.layout.height);
    map.addSource(id, { type: "canvas", canvas, coordinates: this.layout.coordinates, animate: false });
    map.addLayer(
      {
        id,
        type: "raster",
        source: id,
        paint: { "raster-resampling": "linear", "raster-opacity": opacity, "raster-fade-duration": 0 },
      },
      beforeId && map.getLayer(beforeId) ? beforeId : undefined,
    );
  }

  /** Draw one layer at a (fractional) hour; null (outside the forecast) hides the layer. */
  paint(layer: HeatLayer, hour: number | null, visible: boolean): void {
    const show = visible && hour != null && hour >= 0 && hour <= this.grid.hours - 1;
    if (show !== this.shown) {
      this.map.setLayoutProperty(this.id, "visibility", show ? "visible" : "none");
      this.shown = show;
    }
    if (!show) return;
    paintHour(this.image.data, this.layout, this.grid, layer, hour);
    this.ctx.putImageData(this.image, 0, 0);
    // A non-animated canvas source uploads pixels only while playing: play for one frame.
    const src = this.map.getSource(this.id) as CanvasSource;
    cancelAnimationFrame(this.pendingPause);
    src.play();
    this.pendingPause = requestAnimationFrame(() => src.pause());
  }

  remove(): void {
    cancelAnimationFrame(this.pendingPause);
    if (this.map.getLayer(this.id)) this.map.removeLayer(this.id);
    if (this.map.getSource(this.id)) this.map.removeSource(this.id);
  }
}

/** Hour index into a grid for an absolute time, or null outside its forecast window. */
export function hourIndex(grid: { start: string; hours: number }, timeMs: number): number | null {
  const i = Math.round((timeMs - Date.parse(grid.start)) / 3_600_000);
  return i >= 0 && i < grid.hours ? i : null;
}

/** Fractional hour into a grid for an absolute time (6.5 = half past hour 6), or null outside it. */
export function hourPosition(grid: { start: string; hours: number }, timeMs: number): number | null {
  const h = (timeMs - Date.parse(grid.start)) / 3_600_000;
  return h >= 0 && h <= grid.hours - 1 ? h : null;
}

/** The nearest grid cell to a point, if the point is inside the grid's coverage. */
export function nearestCell(grid: Corridor, lng: number, lat: number): number | null {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < grid.points.length; i++) {
    const dx = (grid.points[i][0] - lng) * cosLat;
    const dy = grid.points[i][1] - lat;
    const d = dx * dx + dy * dy;
    if (d < bestD) [best, bestD] = [i, d];
  }
  return best >= 0 && Math.sqrt(bestD) <= grid.cell_deg * 0.75 ? best : null;
}
