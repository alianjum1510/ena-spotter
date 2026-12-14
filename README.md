# Weather-Aware Truck Routing

A React + Django app that helps a truck driver pick the safest of three routes. It weighs the
weather the truck will actually meet (forecast at its ETA at each checkpoint), the load weight
and the travel time.

**Live app:** _add the Render URL here after deploying_ · **Walkthrough:** _add the Loom link_

![Trip planned: three routes, risk-coloured checkpoints, crossed states](docs/screenshot.png)
![Before planning: nationwide weather with hover details](docs/screenshot-national.png)

## What it does

| Requirement | How |
|---|---|
| Origin, destination, departure, load | Sidebar form with place autocomplete (Photon / OSM), `datetime-local` input and load presets |
| 3 route options from a routing API | Valhalla **truck** costing (gross weight = 35,000 lb tractor-trailer + load) with alternates; OSRM alternatives and via-point detours top up to exactly 3 distinct routes |
| Weather every 10 / 25 / 50 mi at the truck's ETA | Checkpoints at 0, 10, 20 … mi and the destination. ETA = departure + time-to-that-mile from the router's per-segment timings. All three intervals are computed in one request, so the toggle is instant |
| Risk from the provided rules | `backend/routing/services/risk.py` follows the client's table verbatim, then applies the load rules (unit-tested at every band edge) |
| Recommend the best route | Lexicographic: No Travel mi → Severe mi → High mi → average risk → travel time, with a one-line reason ("Route B wins on Severe miles: 0 mi vs 42 mi on Route A") |
| Routes, checkpoints, risk, ETAs, summaries on a map | MapLibre map. The selected route is coloured by risk per segment, every checkpoint has a popup (ETA, wind/gust, rain, snow, which factor drove the level, any load rule that fired), and the route cards carry the summaries |
| Corridor heatmap with 0–48 h slider | Hourly forecast grid around the routes; layers for load-aware risk, wind, rain and snow; play button; trucks move along each route to their position at the slider hour |
| *Beyond the brief* | Nationwide weather layer, visible on page load (coarser, cached and shared); hover anywhere for the state, risk, wind, rain and snow at the slider hour; state outlines with crossed states tinted and listed per route (IL → IA → NE → CO); blue sea, with weather clipped at coastlines; sidebar cards and banner coloured by risk level |

## Architecture

```
frontend/  React 18 + TypeScript + Vite + MapLibre GL (no UI kit)
  src/components/MapView.tsx      one imperative map; GeoJSON sources updated in place
  src/components/HeatmapControls  slider / play / layer / legend
  src/lib/risk.ts                 colours + band index shared by all heatmap layers

backend/   Django 5 + DRF, stateless (no database)
  routing/services/
    routing.py    Valhalla truck → OSRM fallback → detours; always 3 distinct routes
    sampling.py   checkpoints + ETAs along the polyline
    weather.py    Open-Meteo client: batching, caching, 429 back-off, ETA→hour selection
    corridor.py   WeatherGrid: one forecast fetch shared by checkpoints and heatmap
    risk.py       threshold table + load rules
    recommend.py  per-route summaries and ranking
    planner.py    orchestration and API payload
  routing/tests/  68 unit + API tests
```

**Request flow (`POST /api/plan`):** routes → weather grid over the corridor (one batched
fetch) → checkpoints for 10/25/50 mi, each interpolated from the grid at its ETA → risk per
checkpoint → miles per level per route → ranking → JSON (gzip, ~70 kB for Chicago → Denver).

### Why a shared weather grid

Open-Meteo's free tier counts **each location** as an API call (600/min, 10,000/day). Asking
for every checkpoint separately costs about 700 calls per plan and hits the limit straight
away. Instead, the backend fetches an hourly series for each cell of a lat/lon lattice
covering the corridor, with a budget of 250 cells. The lattice is as fine as the budget
allows: 0.1° (about 7 mi) for regional trips and 0.5° for 1,000-mile trips. Then:

- each checkpoint is **bilinearly interpolated** from its four surrounding cells at its exact
  ETA, so 10-mile sampling still varies smoothly along the road;
- the heatmap shows **the same cells**, so the slider shows exactly the data the risk
  scores were computed from.

`WEATHER_MAX_CELLS` raises the budget for a paid or self-hosted Open-Meteo.

### Nationwide layer

`GET /api/weather/national` returns a 2° grid (about 140 mi) covering the contiguous US on
land: 271 cells, hourly for 0–50 h. It's cached for 90 minutes and shared by every visitor,
which comes to roughly 4,300 calls a day at most. A failed refresh serves the stale copy.
The land cells are generated once from the us-atlas state outlines
(`frontend/scripts/make_land_cells.mjs`), so no calls are spent on ocean or Canada. Load
only affects risk through the wind rules at 30,000 and 40,000 lb, so risk is precomputed for
the three load bands and the map follows the load field instantly. On the map the nationwide
layer sits under the finer trip-corridor layer, and both sit under the basemap's water
layer, so seas stay blue and the weather is clipped at coastlines.

### Map performance

- **The heatmap is exact, not density-based.** The weather grid is a regular lattice, so it
  is drawn as a tiny canvas with one pixel per cell (about 250 pixels). MapLibre stretches it
  over the corridor with GPU bilinear filtering. The result is a smooth surface whose colour is
  the cell's real value. A classic density heatmap would colour by how tightly points are
  packed instead: an isolated Moderate cell would show as Low green, which is misleading.
- **The slider is cheap.** All 49 hours × 4 layers arrive in the first response. Moving the
  slider repaints about 250 pixels and re-uploads one tiny texture: no network, no GeoJSON
  re-upload, no React re-render of map data.
- Every layer is mapped onto the same 0–4 "band index" (wind 25 mph → 1.0 Moderate,
  40 mph → 2.5 …), so one colour ramp matches the risk legend for every layer.
- Route geometry is simplified server-side (Douglas–Peucker, about 40 m), and the plan
  response is gzipped.

## Risk rules (as implemented)

| Level | Wind (mph) | Rain (in/hr) | Snow (in/hr) |
|---|---|---|---|
| Low | < 25 | < 0.10 | < 0.5 |
| Moderate | 25 – < 35 | 0.10 – < 0.25 | 0.5 – < 1.0 |
| High | 35 – < 45 | 0.25 – < 0.50 | 1.0 – < 2.0 |
| Severe | 45 – < 55 | 0.50 – 1.00 | 2.0 – 3.0 |
| No Travel | ≥ 55 | > 1.00 | > 3.0 |

Load rules: wind in the Severe band (45–54 mph) with more than 30,000 lb → **No Travel**.
Wind in the High band (35–44 mph) with more than 40,000 lb → **Severe**. The checkpoint level
is the worst of wind, rain and snow.

## Assumptions

1. **Band edges** are lower-inclusive (25 mph is Moderate, 0.25 in/hr is High). No Travel for
   rain and snow starts strictly above 1.00 / 3.0, as the brief writes ">".
2. **Wind** means sustained 10 m wind (`wind_speed_10m`). Gusts are shown but not classified,
   because the brief's thresholds read as sustained speeds.
3. **Rain** = Open-Meteo `rain + showers`, **snow** = `snowfall` (depth in inches). Both are
   totals for the preceding hour, so an ETA of 13:20 reads the 14:00 value (the hour that
   covers 13:00–14:00). Wind is instantaneous, so it uses the nearest hour.
4. **Miles per level**: each checkpoint stands for the road from halfway-to-previous to
   halfway-to-next checkpoint. These stretches partition the route exactly.
5. **No Travel miles rank before Severe miles.** The brief lists "fewest Severe miles" first,
   but a No Travel stretch is strictly worse. Average risk is distance-weighted on a 0–4 scale
   and compared in 0.05 steps, so a negligible difference lets travel time decide.
6. **Load** = cargo weight. Routing uses gross weight = 35,000 lb tare + load for truck
   restrictions.
7. **Truck speeds**: Valhalla's truck profile already uses them. OSRM is a car router, so its
   segment speeds are capped at 65 mph.
8. **Heatmap hour 0 = departure** (floored to the hour), so the slider shows the trip
   window, and the trucks on the map are where they would be at that hour.
9. Departure must be between now and 10 days ahead (the forecast horizon, leaving room for
   the trip and the 48 h heatmap).

## Running it

Everything runs in Docker. Nothing needs installing on the host except Docker.

```bash
make dev    # http://localhost:5173 (Vite, hot reload) + API on :8000
make test   # backend pytest + frontend vitest
make lint   # ruff + eslint + tsc
make prod   # production image on http://localhost:8080
```

No API keys are needed: Valhalla (FOSSGIS), OSRM demo, Open-Meteo, Photon and Nominatim are
all public.

### Configuration and secrets

All settings come from environment variables, documented with defaults in
[`.env.example`](.env.example).

- **Local:** `make env` copies it to `.env` and writes a freshly generated
  `DJANGO_SECRET_KEY`. `make dev` and `make prod` do this automatically the first time and
  never overwrite an existing `.env`. Docker Compose loads `.env` into the backend and prod
  containers (`env_file`). Restart them after editing it.
- **Never committed, never baked into an image:** `.env` is excluded by both `.gitignore`
  and `.dockerignore`. The image build uses a throwaway key for `collectstatic` only.
- **Fails closed:** with `DJANGO_DEBUG=0`, Django refuses to start if `DJANGO_SECRET_KEY` is
  missing or still a placeholder. Only debug mode falls back to an insecure dev key.
- **Production:** secrets live in the host's environment. Render generates
  `DJANGO_SECRET_KEY` (see `render.yaml`); set any overrides in the dashboard.

## Deploying

**Vercel (live demo).** `vercel.json` builds the React app as static files and runs the
Django API as a Python serverless function (`api/index.py`), with `/api/*` rewritten to it.
Both live on one domain, so no CORS setup is needed. Set `DJANGO_SECRET_KEY` (a random
secret) and `DJANGO_DEBUG=0` in the project's Environment Variables. Trade-off: the
in-memory caches only live as long as a function instance, so cold starts fetch weather again.

**Docker (any container host).** The root `Dockerfile` builds one image: Django + gunicorn
serving the API and the built React app through WhiteNoise. `render.yaml` deploys it on
Render (New → Blueprint). Health check: `/api/health`.

## Authorship

I designed this project and made every architectural decision. That includes the shared
weather grid, the bilinear interpolation of checkpoints, the lexicographic ranking, the
Valhalla → OSRM fallback chain, the nationwide layer and the Docker-only workflow. I used
Claude as a coding assistant to help implement and test these decisions, and I reviewed and
directed all of its work.

## Limits and next steps

- The public routing and weather servers are rate-limited and have no SLA. For production,
  self-host Valhalla and Open-Meteo, or use paid tiers.
- Plan results are cached for 15 minutes in process memory. Redis would share them across workers.
- Possible extras, left out on purpose ("correctness over features"): stop and rest-break
  planning, departure-time optimisation, visibility and ice risk.
