import "./style.css";
import { drawChart, type Point } from "./chart";

interface Metric { key: string; label: string; unit: string; decimals: number }
interface Reading { ts: number; device: string; metrics: Record<string, { value: number; level: string | null }> }
interface Latest { reading: Reading | null; last_poll: number | null; error: string | null; now: number }

const RANGES = [
  { label: "6 h", hours: 6 },
  { label: "24 h", hours: 24 },
  { label: "7 d", hours: 168 },
  { label: "30 d", hours: 720 },
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const tilesEl = $("tiles"), statusEl = $("status"), deviceEl = $("device");
const chartEl = $("chart"), chartTitle = $("chart-title"), chartNote = $("chart-note"), rangesEl = $("ranges");

let metrics: Metric[] = [];
let selected = localStorage.getItem("kerair.metric") ?? "co2";
let hours = Number(localStorage.getItem("kerair.hours")) || 24;
let series: Point[] = [];
let pollSeconds = 60;

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json() as Promise<T>;
}

/** Map Atmo's level wording onto a status colour; the wording itself is always shown. */
function levelColor(level: string | null): string {
  const l = (level ?? "").toLowerCase();
  if (!l) return "var(--neutral)";
  if (/(very|severe|hazard|danger|extreme)/.test(l)) return "var(--critical)";
  if (/(polluted|poor|bad|unhealthy|loud|high|hot|cold|dry|humid|wet)/.test(l)) return "var(--serious)";
  if (/(moderate|fair|medium|warm|cool)/.test(l)) return "var(--warning)";
  if (/(good|comfortable|quiet|excellent|calm|normal)/.test(l)) return "var(--good)";
  return "var(--neutral)";
}

const fmt = (m: Metric, v: number) => v.toFixed(m.decimals);

function ago(seconds: number): string {
  if (seconds < 90) return "just now";
  if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 129600) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} d ago`;
}

function renderTiles(reading: Reading | null) {
  tilesEl.replaceChildren(
    ...metrics.map((m) => {
      const item = reading?.metrics[m.key];
      const b = document.createElement("button");
      b.className = "tile";
      b.type = "button";
      b.setAttribute("aria-pressed", String(m.key === selected));
      const label = document.createElement("span");
      label.className = "label";
      label.textContent = m.label;
      const value = document.createElement("span");
      value.className = "value";
      value.textContent = item ? fmt(m, item.value) : "–";
      if (m.unit) {
        const unit = document.createElement("span");
        unit.className = "unit";
        unit.textContent = m.unit;
        value.append(unit);
      }
      b.append(label, value);
      if (item?.level) {
        const level = document.createElement("span");
        level.className = "level";
        level.style.setProperty("--dot", levelColor(item.level));
        level.textContent = item.level;
        b.append(level);
      }
      b.addEventListener("click", () => {
        selected = m.key;
        localStorage.setItem("kerair.metric", selected);
        renderTiles(reading);
        void loadHistory();
      });
      return b;
    }),
  );
}

function renderRanges() {
  rangesEl.replaceChildren(
    ...RANGES.map((r) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = r.label;
      b.setAttribute("aria-pressed", String(r.hours === hours));
      b.addEventListener("click", () => {
        hours = r.hours;
        localStorage.setItem("kerair.hours", String(hours));
        renderRanges();
        void loadHistory();
      });
      return b;
    }),
  );
}

let historyRange = { start: 0, end: 0, bucket: 60 };

function redraw() {
  const m = metrics.find((x) => x.key === selected);
  if (!m) return;
  drawChart(chartEl, series, {
    start: historyRange.start, end: historyRange.end, bucket: historyRange.bucket,
    format: (v) => fmt(m, v) + (m.unit ? ` ${m.unit}` : ""),
    decimals: m.decimals,
  });
}

async function loadHistory() {
  const m = metrics.find((x) => x.key === selected) ?? metrics[0];
  if (!m) return;
  selected = m.key;
  chartTitle.textContent = m.unit ? `${m.label} (${m.unit})` : m.label;
  try {
    const h = await getJson<{ start: number; end: number; bucket: number; points: Point[] }>(
      `/api/history?metric=${encodeURIComponent(m.key)}&hours=${hours}`,
    );
    if (m.key !== selected) return;
    series = h.points;
    historyRange = h;
    chartNote.textContent = series.length > 1
      ? h.bucket > 60 ? `Each point is a ${Math.round(h.bucket / 60)}-minute average; the band shows the minimum and maximum.` : "One point per minute."
      : "";
    redraw();
  } catch (e) {
    chartNote.textContent = `Could not load history: ${(e as Error).message}`;
  }
}

async function refresh() {
  try {
    const l = await getJson<Latest>("/api/latest");
    if (l.reading) deviceEl.textContent = l.reading.device;
    statusEl.classList.toggle("error", !!l.error);
    if (l.error) statusEl.textContent = `Not updating: ${l.error}`;
    else if (l.reading) {
      const age = l.now - l.reading.ts;
      statusEl.textContent = `Sensor reading from ${ago(age)}` + (age > 900 ? " — the sensor may be offline" : "");
    } else statusEl.textContent = "Waiting for the first reading…";
    renderTiles(l.reading);
  } catch {
    statusEl.classList.add("error");
    statusEl.textContent = "Cannot reach the Kerair server.";
  }
}

async function start() {
  const meta = await getJson<{ metrics: Metric[]; poll_seconds: number }>("/api/meta");
  metrics = meta.metrics;
  pollSeconds = meta.poll_seconds;
  if (!metrics.some((m) => m.key === selected)) selected = metrics[0].key;
  renderRanges();
  await refresh();
  await loadHistory();
  setInterval(() => { if (!document.hidden) { void refresh(); void loadHistory(); } }, pollSeconds * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { void refresh(); void loadHistory(); } });
  new ResizeObserver(redraw).observe(chartEl);
}

start().catch((e) => {
  statusEl.classList.add("error");
  statusEl.textContent = `Cannot reach the Kerair server (${(e as Error).message}).`;
});
