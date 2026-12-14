/** Binary-search interpolation along a polyline by a cumulative measure (miles or seconds). */
export function pointAt(
  coords: [number, number][],
  cum: number[],
  x: number,
): [number, number] {
  if (x <= cum[0]) return coords[0];
  const last = cum.length - 1;
  if (x >= cum[last]) return coords[last];
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= x) lo = mid;
    else hi = mid;
  }
  const t = cum[hi] === cum[lo] ? 0 : (x - cum[lo]) / (cum[hi] - cum[lo]);
  return [
    coords[lo][0] + t * (coords[hi][0] - coords[lo][0]),
    coords[lo][1] + t * (coords[hi][1] - coords[lo][1]),
  ];
}

/** Converts one cumulative measure to another along the same vertices (e.g. seconds → miles). */
export function measureAt(cum: number[], values: number[], x: number): number {
  if (x <= cum[0]) return values[0];
  const last = cum.length - 1;
  if (x >= cum[last]) return values[last];
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= x) lo = mid;
    else hi = mid;
  }
  const t = cum[hi] === cum[lo] ? 0 : (x - cum[lo]) / (cum[hi] - cum[lo]);
  return values[lo] + t * (values[hi] - values[lo]);
}

/** The part of a polyline between two cumulative measures, endpoints interpolated. */
export function slice(
  coords: [number, number][],
  cum: number[],
  from: number,
  to: number,
): [number, number][] {
  const out: [number, number][] = [pointAt(coords, cum, from)];
  for (let i = 0; i < coords.length; i++) if (cum[i] > from && cum[i] < to) out.push(coords[i]);
  out.push(pointAt(coords, cum, to));
  return out;
}
