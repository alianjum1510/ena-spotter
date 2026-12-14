import { describe, expect, it } from "vitest";
import { loadStates, stateAt, statesCrossed } from "./states";

describe("states", async () => {
  const idx = await loadStates();

  it("loads all 50 states plus DC", () => {
    expect(idx.shapes.length).toBeGreaterThanOrEqual(51);
  });

  it("finds the state containing a point", () => {
    expect(stateAt(idx, [-87.63, 41.88])).toBe("Illinois"); // Chicago
    expect(stateAt(idx, [-104.99, 39.74])).toBe("Colorado"); // Denver
    expect(stateAt(idx, [-40, 30])).toBeNull(); // Atlantic
  });

  it("lists crossed states in driving order", () => {
    const chicagoToDenverViaI80: [number, number][] = [
      [-87.63, 41.88], [-90.6, 41.5], [-93.6, 41.6], [-96.0, 41.26], [-100.8, 41.1], [-104.99, 39.74],
    ];
    expect(statesCrossed(idx, chicagoToDenverViaI80)).toEqual(["Illinois", "Iowa", "Nebraska", "Colorado"]);
  });
});
