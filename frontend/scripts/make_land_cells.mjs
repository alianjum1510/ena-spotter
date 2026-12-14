// Generates backend/routing/data/conus_cells.json: the lattice cells (deg spacing) whose
// centre lies on, or within ~0.6 cell of, the contiguous US. Run inside Docker:
//   docker compose run --rm --no-deps frontend node scripts/make_land_cells.mjs > backend/routing/data/conus_cells.json
import { readFileSync } from "node:fs";
import { feature } from "topojson-client";

const DEG = Number(process.env.DEG ?? 2);
const topo = JSON.parse(readFileSync(new URL("../node_modules/us-atlas/states-10m.json", import.meta.url)));
const states = feature(topo, topo.objects.states).features.filter(
  (f) => !["Alaska", "Hawaii", "Puerto Rico", "American Samoa", "Guam",
    "Commonwealth of the Northern Mariana Islands", "United States Virgin Islands"].includes(f.properties.name),
);
const polys = states.flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates));

function inside(x, y) {
  return polys.some((rings) => {
    let c = false;
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
      }
    return c;
  });
}

// A cell counts as land if its centre or any of 8 probes at 0.6 cell is inside the US.
const probes = [[0, 0], ...[[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => [a * 0.6, b * 0.6])];
const cells = [];
for (let i = Math.floor(24 / DEG); i <= Math.ceil(50 / DEG); i++)
  for (let j = Math.floor(-126 / DEG); j <= Math.ceil(-66 / DEG); j++)
    if (probes.some(([a, b]) => inside((j + b) * DEG, (i + a) * DEG))) cells.push([i, j]);

process.stdout.write(JSON.stringify({ deg: DEG, source: "us-atlas states-10m (CONUS)", cells }) + "\n");
process.stderr.write(`deg=${DEG}: ${cells.length} cells\n`);
