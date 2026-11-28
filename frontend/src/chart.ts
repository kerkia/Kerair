/** Single-series time chart drawn as SVG, with a min/max band and a hover crosshair. */
export type Point = [ts: number, avg: number, min: number, max: number];

export interface ChartOptions {
  start: number;
  end: number;
  bucket: number;
  decimals: number;
  format: (v: number) => string;
}

const NS = "http://www.w3.org/2000/svg";
const el = (name: string, attrs: Record<string, string | number>) => {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

function niceTicks(lo: number, hi: number, count: number): number[] {
  const span = hi - lo || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const ticks: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.999; v += step) ticks.push(v);
  return ticks;
}

function timeLabel(ts: number, spanHours: number): string {
  const d = new Date(ts * 1000);
  return spanHours <= 48
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "numeric", month: "short" });
}

export function drawChart(host: HTMLElement, points: Point[], o: ChartOptions): void {
  host.replaceChildren();
  const W = host.clientWidth, H = host.clientHeight;
  if (!W || !H) return;
  if (points.length < 2) {
    const msg = document.createElement("div");
    msg.className = "empty";
    msg.textContent = "Not enough history yet. Readings are saved every minute while the server runs.";
    host.append(msg);
    return;
  }

  const lows = points.map((p) => p[2]), highs = points.map((p) => p[3]);
  let lo = Math.min(...lows), hi = Math.max(...highs);
  if (hi - lo < 10 ** -o.decimals * 4) { lo -= 10 ** -o.decimals * 2; hi += 10 ** -o.decimals * 2; }
  const ticks = niceTicks(lo, hi, 4);
  lo = ticks[0]; hi = ticks[ticks.length - 1];
  const tickDecimals = Math.max(o.decimals, ticks.some((t) => Math.abs(t - Math.round(t)) > 1e-9) ? 1 : 0);
  const tickText = ticks.map((t) => t.toFixed(tickDecimals));

  const m = { top: 10, right: 12, bottom: 24, left: 14 + Math.max(...tickText.map((t) => t.length)) * 6.5 };
  const x = (ts: number) => m.left + ((ts - o.start) / (o.end - o.start)) * (W - m.left - m.right);
  const y = (v: number) => m.top + (1 - (v - lo) / (hi - lo)) * (H - m.top - m.bottom);

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "History chart" });

  ticks.forEach((t, i) => {
    svg.append(el("line", { class: "grid", x1: m.left, x2: W - m.right, y1: y(t), y2: y(t) }));
    const label = el("text", { class: "axis-text", x: m.left - 8, y: y(t) + 4, "text-anchor": "end" });
    label.textContent = tickText[i];
    svg.append(label);
  });

  const spanHours = (o.end - o.start) / 3600;
  const xCount = Math.max(2, Math.min(6, Math.floor((W - m.left - m.right) / 110)));
  for (let i = 0; i <= xCount; i++) {
    const ts = o.start + ((o.end - o.start) * i) / xCount;
    const label = el("text", {
      class: "axis-text", x: x(ts), y: H - 6,
      "text-anchor": i === 0 ? "start" : i === xCount ? "end" : "middle",
    });
    label.textContent = timeLabel(ts, spanHours);
    svg.append(label);
  }

  // Split into runs so a sensor outage shows as a gap instead of a straight line.
  const runs: Point[][] = [];
  for (const p of points) {
    const last = runs[runs.length - 1];
    if (last && p[0] - last[last.length - 1][0] <= o.bucket * 3) last.push(p);
    else runs.push([p]);
  }
  const showBand = o.bucket > 60;
  for (const run of runs) {
    if (showBand && run.length > 1) {
      const top = run.map((p) => `${x(p[0]).toFixed(1)},${y(p[3]).toFixed(1)}`);
      const bottom = run.map((p) => `${x(p[0]).toFixed(1)},${y(p[2]).toFixed(1)}`).reverse();
      svg.append(el("polygon", { class: "band", points: [...top, ...bottom].join(" ") }));
    }
  }
  for (const run of runs) {
    if (run.length === 1) svg.append(el("circle", { class: "dot", cx: x(run[0][0]), cy: y(run[0][1]), r: 3 }));
    else svg.append(el("polyline", { class: "line", points: run.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ") }));
  }

  const cross = el("line", { class: "cross", y1: m.top, y2: H - m.bottom, visibility: "hidden" });
  const dot = el("circle", { class: "dot", r: 4.5, visibility: "hidden" });
  svg.append(cross, dot);
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;

  const move = (clientX: number) => {
    const px = clientX - host.getBoundingClientRect().left;
    let best = points[0];
    for (const p of points) if (Math.abs(x(p[0]) - px) < Math.abs(x(best[0]) - px)) best = p;
    const bx = x(best[0]), by = y(best[1]);
    cross.setAttribute("x1", String(bx)); cross.setAttribute("x2", String(bx));
    dot.setAttribute("cx", String(bx)); dot.setAttribute("cy", String(by));
    cross.setAttribute("visibility", "visible"); dot.setAttribute("visibility", "visible");
    const when = new Date(best[0] * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    tip.textContent = `${o.format(best[1])} · ${when}`;
    tip.hidden = false;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(W - half - 2, Math.max(half + 2, bx))}px`;
    tip.style.top = `${Math.max(tip.offsetHeight + 2, by - 10)}px`;
  };
  const leave = () => {
    cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.hidden = true;
  };
  svg.addEventListener("pointermove", (e) => move(e.clientX));
  svg.addEventListener("pointerdown", (e) => move(e.clientX));
  svg.addEventListener("pointerleave", leave);

  host.append(svg, tip);
}
