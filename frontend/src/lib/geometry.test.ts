import { describe, expect, it } from "vitest";
import { measureAt, pointAt } from "./geometry";

const secs = [0, 100, 300];
const miles = [0, 2, 10];

describe("measureAt", () => {
  it("interpolates one measure from another", () => {
    expect(measureAt(secs, miles, 50)).toBe(1);
    expect(measureAt(secs, miles, 200)).toBe(6);
  });

  it("clamps before the start and after the end", () => {
    expect(measureAt(secs, miles, -10)).toBe(0);
    expect(measureAt(secs, miles, 999)).toBe(10);
  });
});

describe("pointAt", () => {
  it("places a point between vertices", () => {
    const coords: [number, number][] = [[0, 0], [2, 0], [2, 4]];
    expect(pointAt(coords, secs, 200)).toEqual([2, 2]);
  });
});
