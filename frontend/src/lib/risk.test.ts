import { describe, expect, it } from "vitest";
import { pointAt, slice } from "./geometry";
import { bandIndex } from "./risk";

describe("bandIndex", () => {
  it("puts band edges on integer levels", () => {
    expect(bandIndex("wind", 25)).toBe(1);
    expect(bandIndex("wind", 55)).toBe(4);
    expect(bandIndex("rain", 0.25)).toBe(2);
    expect(bandIndex("snow", 2)).toBe(3);
  });
  it("interpolates inside a band", () => {
    expect(bandIndex("wind", 40)).toBeCloseTo(2.5);
    expect(bandIndex("wind", 12.5)).toBeCloseTo(0.5);
  });
  it("caps at No Travel and handles missing data", () => {
    expect(bandIndex("snow", 9)).toBe(4);
    expect(bandIndex("rain", null)).toBe(0);
  });
});

describe("geometry", () => {
  const line: [number, number][] = [[0, 0], [10, 0], [10, 10]];
  const cum = [0, 10, 20];
  it("interpolates a point by measure", () => {
    expect(pointAt(line, cum, 15)).toEqual([10, 5]);
  });
  it("slices with interpolated ends", () => {
    expect(slice(line, cum, 5, 15)).toEqual([[5, 0], [10, 0], [10, 5]]);
  });
});
