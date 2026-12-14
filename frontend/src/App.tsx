import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckpointTable } from "./components/CheckpointTable";
import { HeatmapControls } from "./components/HeatmapControls";
import { MapView } from "./components/MapView";
import { NationalSummary } from "./components/NationalSummary";
import { RouteCards } from "./components/RouteCards";
import { DEFAULT_LOAD_LB, TripForm } from "./components/TripForm";
import { fetchNational, planTrip } from "./lib/api";
import { formatDateTime } from "./lib/format";
import { levelColor, loadClass } from "./lib/risk";
import { type StatesIndex, loadStates, statesCrossed } from "./lib/states";
import type { Corridor, HeatLayer, National, Plan, PlanRequest } from "./lib/types";
import { hourIndex } from "./lib/weatherRaster";

const SLIDER_HOURS = 49; // 0…48
const LOADING_STEPS = [
  "Finding 3 truck routes…",
  "Placing checkpoints and ETAs…",
  "Fetching forecasts at each ETA…",
  "Scoring risk and ranking routes…",
];

export default function App() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [interval, setIntervalMi] = useState("25");
  const [selected, setSelected] = useState("A");
  const [focused, setFocused] = useState<number | null>(null);
  const [hour, setHour] = useState(0);
  const [heatLayer, setHeatLayer] = useState<HeatLayer>("risk");
  const [showHeat, setShowHeat] = useState(true);
  const [showNational, setShowNational] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [formLoad, setFormLoad] = useState(DEFAULT_LOAD_LB);
  const [states, setStates] = useState<StatesIndex | null>(null);
  const [nationalRaw, setNationalRaw] = useState<National | null>(null);
  const inflight = useRef<AbortController | null>(null);

  const analysis = plan?.analyses[interval] ?? null;

  useEffect(() => {
    loadStates().then(setStates).catch(() => {}); // outlines are a nicety; the app works without
    fetchNational().then(setNationalRaw).catch(() => {}); // likewise the nationwide overlay
  }, []);

  // The nationwide grid as a heatmap grid, with risk for the current load band.
  const loadLb = plan?.request.load_lb ?? formLoad;
  const national = useMemo<Corridor | null>(() => {
    if (!nationalRaw) return null;
    return { ...nationalRaw, values: { ...nationalRaw.values, risk: nationalRaw.risk_by_load[loadClass(loadLb)] } };
  }, [nationalRaw, loadLb]);

  // Slider hour 0 = the trip's departure hour, or "now" before a trip is planned.
  const timeStart = plan?.corridor.start ?? nationalRaw?.start ?? null;
  const timeMs = timeStart ? Date.parse(timeStart) + hour * 3_600_000 : 0;

  // States each route passes through, in driving order.
  const crossed = useMemo<Record<string, string[]>>(() => {
    if (!plan || !states) return {};
    return Object.fromEntries(plan.routes.map((r) => [r.id, statesCrossed(states, r.geometry)]));
  }, [plan, states]);

  useEffect(() => {
    if (!loading) return;
    setStep(0);
    const id = setInterval(() => setStep((s) => Math.min(s + 1, LOADING_STEPS.length - 1)), 1800);
    return () => clearInterval(id);
  }, [loading]);

  const submit = useCallback(
    async (req: PlanRequest) => {
      inflight.current?.abort();
      const ctrl = new AbortController();
      inflight.current = ctrl;
      setLoading(true);
      setError(null);
      try {
        const p = await planTrip(req, ctrl.signal);
        setPlan(p);
        setSelected(p.analyses[interval]?.recommended ?? p.routes[0].id);
        setFocused(null);
        setHour(0);
        setPlaying(false);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message);
      } finally {
        if (inflight.current === ctrl) setLoading(false);
      }
    },
    [interval],
  );

  const selectRoute = useCallback((id: string) => {
    setSelected(id);
    setFocused(null);
  }, []);

  const bestLevel = analysis ? analysis.summaries[analysis.recommended].max_level : null;

  return (
    <div className="app">
      <aside className="sidebar">
        <header>
          <h1> Weather-Aware Truck Routing</h1>
          <p>Three truck routes, forecast at the hour you reach each checkpoint, scored by the risk and load rules.</p>
        </header>
        <TripForm loading={loading} onSubmit={submit} onLoadChange={setFormLoad} />
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}

        {plan && analysis && (
          <section className="results">
            <div className="results-head">
              <h2>Routes</h2>
              <div className="segmented" role="radiogroup" aria-label="Checkpoint interval">
                {plan.intervals.map((iv) => (
                  <button
                    key={iv}
                    role="radio"
                    aria-checked={interval === String(iv)}
                    className={interval === String(iv) ? "on" : ""}
                    onClick={() => {
                      setIntervalMi(String(iv));
                      setFocused(null);
                    }}
                  >
                    every {iv} mi
                  </button>
                ))}
              </div>
            </div>
            <div className="recommendation" style={{ "--risk": levelColor(bestLevel) } as CSSProperties}>
              <b>Recommended: Route {analysis.recommended}</b>
              <span>{analysis.reason}</span>
            </div>
            {plan.warnings.map((w) => (
              <div key={w} className="warning">
                {w}
              </div>
            ))}
            <RouteCards
              routes={plan.routes}
              analysis={analysis}
              selected={selected}
              onSelect={selectRoute}
              crossed={crossed}
            />
            <h3>
              Route {selected} checkpoints{" "}
              <small>
                ({analysis.checkpoints[selected].length}, departing {formatDateTime(plan.request.departure)})
              </small>
            </h3>
            <CheckpointTable checkpoints={analysis.checkpoints[selected]} focused={focused} onFocus={setFocused} />
          </section>
        )}
        {!plan && !loading && (
          <section className="empty">
            {national && (
              <NationalSummary national={national} hour={hourIndex(national, timeMs)} time={timeMs} loadLb={loadLb} />
            )}
            <p>
              Pick a trip and press <b>Plan routes</b>. Chicago → Denver is pre-filled. Drag the slider or hover the map
              to explore the next 48 hours of weather.
            </p>
          </section>
        )}
      </aside>

      <main className="main">
        <MapView
          plan={plan}
          analysis={analysis}
          selected={selected}
          onSelect={selectRoute}
          hour={hour}
          heatLayer={heatLayer}
          showHeat={showHeat}
          focused={focused}
          onFocus={setFocused}
          states={states}
          crossedStates={crossed[selected] ?? []}
          national={national}
          showNational={showNational}
          timeStart={timeStart ?? new Date().toISOString()}
        />
        {timeStart && (
          <HeatmapControls
            start={timeStart}
            departure={plan?.request.departure ?? null}
            hours={SLIDER_HOURS}
            hour={hour}
            onHour={setHour}
            layer={heatLayer}
            onLayer={setHeatLayer}
            showTrip={plan ? showHeat : null}
            onShowTrip={setShowHeat}
            showNational={national ? showNational : null}
            onShowNational={setShowNational}
            playing={playing}
            onPlaying={setPlaying}
          />
        )}
        {loading && (
          <div className="loading" aria-live="polite">
            <i className="spinner" aria-hidden />
            {LOADING_STEPS[step]}
          </div>
        )}
      </main>
    </div>
  );
}
