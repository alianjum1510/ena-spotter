import { describe, expect, it } from "vitest";
import { paintHour, rampColor, rasterLayout } from "./heatRaster";
import type { Corridor } from "./types";

const corridor: Corridor = {
  start: "2026-01-05T00:00:00+00:00",
  hours: 2,
  cell_deg: 0.5,
  step_mi: 34.5,
  // [lon, lat]: a 2 (lat) x 3 (lon) lattice with the south-east corner missing
  points: [[-100, 40.5], [-99.5, 40.5], [-99, 40.5], [-100, 40], [-99.5, 40]],
  values: {
    risk: [[0, 1], [2, 0], [3, 0], [4, 0], [null, 0]],
    wind: [[10, 0], [30, 0], [40, 0], [50, 0], [60, 0]],
    rain: [[0, 0], [0, 0], [0, 0], [0, 0], [0, 0]],
    snow: [[0, 0], [0, 0], [0, 0], [0, 0], [0, 0]],
  },
};

const pixel = (out: Uint8ClampedArray, p: number) => Array.from(out.slice(p * 4, p * 4 + 4));

describe("rasterLayout", () => {
  it("one pixel per cell at upsample 1, north row first", () => {
    const l = rasterLayout(corridor);
    expect([l.width, l.height]).toEqual([3, 2]);
    expect(l.coordinates[0]).toEqual([-100.25, 40.75]); // top-left, half a cell outside
    expect(l.coordinates[2]).toEqual([-98.75, 39.75]); // bottom-right
  });

  it("upsampling multiplies the resolution but keeps the same footprint", () => {
    const l = rasterLayout(corridor, 4);
    expect([l.width, l.height]).toEqual([12, 8]);
    expect(l.coordinates).toEqual(rasterLayout(corridor).coordinates);
  });

  it("mask hides pixels", () => {
    // Pixel centres sit at -100.125, -99.875, -99.625 …; keep the first two columns.
    const l = rasterLayout(corridor, 2, (lon) => lon < -99.7);
    const shown = Array.from(l.visible).reduce((a, b) => a + b, 0);
    expect(shown).toBe(2 * 4); // 2 pixel columns x 4 rows
  });
});

describe("paintHour", () => {
  it("colours cells by level at cell centres", () => {
    const l = rasterLayout(corridor);
    const out = new Uint8ClampedArray(l.width * l.height * 4);
    paintHour(out, l, corridor, "risk", 0);
    expect(pixel(out, 3).slice(0, 3)).toEqual([126, 34, 206]); // No Travel purple
    expect(pixel(out, 1).slice(0, 3)).toEqual([249, 115, 22]); // High orange
  });

  it("drops missing cells instead of treating them as zero", () => {
    const l = rasterLayout(corridor);
    const out = new Uint8ClampedArray(l.width * l.height * 4);
    paintHour(out, l, corridor, "risk", 0);
    expect(pixel(out, 4)[3]).toBe(0); // its only cell is null -> transparent
    expect(pixel(out, 5)[3]).toBe(0); // no cell there at all
  });

  it("interpolates values, not colours, between cells", () => {
    const l = rasterLayout(corridor, 2);
    const out = new Uint8ClampedArray(l.width * l.height * 4);
    paintHour(out, l, corridor, "risk", 0);
    // Top-row pixel 2 sits 3/4 of the way from a Low (0) cell to a High (2) cell: band 1.5,
    // i.e. between Moderate yellow and High orange. Blending the two RGB colours instead
    // would give a muddy red ≈ 192.
    const p = pixel(out, 2);
    expect(p[3]).toBeGreaterThan(0);
    expect(p[0]).toBeGreaterThan(230);
    expect(p.slice(0, 3)).toEqual(rampColor(1.5).slice(0, 3).map(Math.round));
  });

  it("blends neighbouring hours for a fractional hour", () => {
    const l = rasterLayout(corridor);
    const out = new Uint8ClampedArray(l.width * l.height * 4);
    // Cell 1 goes High (2) at hour 0 -> Low (0) at hour 1: halfway is band 1, Moderate.
    paintHour(out, l, corridor, "risk", 0.5);
    expect(pixel(out, 1).slice(0, 3)).toEqual(rampColor(1).slice(0, 3).map(Math.round));
    // A cell missing at one hour takes the other hour's value rather than vanishing.
    expect(pixel(out, 4)[3]).toBeGreaterThan(0);
  });
});

describe("rampColor", () => {
  it("hits the legend colours exactly on integer levels", () => {
    expect(rampColor(1).slice(0, 3)).toEqual([234, 179, 8]);
    expect(rampColor(3).slice(0, 3)).toEqual([220, 38, 38]);
  });
});
