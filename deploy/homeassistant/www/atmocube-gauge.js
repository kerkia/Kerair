// Atmocube gauge card for Home Assistant dashboards.
//
// A banded gauge that prints the start and end of its scale, which the
// built-in gauge card cannot do. Two layouts:
//   layout: arc  (default) half-circle gauge with a needle
//   layout: bar  one-line box: icon, name and value, with a small banded bar
//
// Example:
//   type: custom:atmo-gauge-card
//   entity: sensor.atmocube_co2
//   name: CO₂
//   min: 400
//   max: 2000
//   segments:
//     - { from: 400, color: "#2e9e44", label: Good }
//     - { from: 600, color: "#f2c037" }
//
// `label` is optional; in the bar layout the label of the band the value is
// in is shown after the value. Loaded through `frontend: extra_module_url`
// in configuration.yaml (served from config/www as /local/).

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Icons for the bar layout when the card and the entity do not name one.
const ICONS = {
  illuminance: "mdi:brightness-5",
  atmospheric_pressure: "mdi:gauge",
  humidity: "mdi:water-percent",
  temperature: "mdi:thermometer",
  sound_pressure: "mdi:ear-hearing",
};

const STYLE = `
  :host { display: block; height: 100%; }
  ha-card { height: 100%; box-sizing: border-box; cursor: pointer; overflow: hidden; }
  ha-card.arc { display: flex; align-items: center; justify-content: center; padding: 8px 6px 6px; }
  svg { display: block; width: 100%; }
  .band { fill: none; stroke-width: 11; }
  .needle-bg { stroke: var(--ha-card-background, var(--card-background-color, #fff)); stroke-width: 5.5; stroke-linecap: round; }
  .needle { stroke: var(--primary-text-color, #212121); stroke-width: 2.6; stroke-linecap: round; }
  text { font-family: var(--ha-font-family-body, inherit); text-anchor: middle; }
  .val { fill: var(--primary-text-color, #212121); font-weight: 500; }
  .mm { fill: var(--secondary-text-color, #727272); font-size: 8px; }
  .name { fill: var(--primary-text-color, #212121); font-size: 10.5px; }
  ha-card.bar { display: flex; align-items: center; gap: 10px; padding: 6px 12px; min-height: 56px; }
  .icon { flex: none; width: 24px; height: 24px; color: var(--state-icon-color, var(--secondary-text-color)); --mdc-icon-size: 24px; }
  .icon ha-icon { display: block; }
  .info { flex: 1 1 45%; min-width: 0; }
  .info div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bname { font-size: 14px; font-weight: 500; line-height: 20px; color: var(--primary-text-color, #212121); }
  .bval { font-size: 12px; line-height: 16px; color: var(--secondary-text-color, #727272); }
  .scale { flex: 1 1 55%; min-width: 0; padding-top: 4px; }
  .track { position: relative; height: 10px; }
  .segs { display: flex; height: 100%; border-radius: 5px; overflow: hidden; }
  .seg { height: 100%; }
  .marker { position: absolute; top: -4px; width: 4px; height: 18px; margin-left: -2px; border-radius: 2px;
    background: var(--primary-text-color, #212121);
    box-shadow: 0 0 0 1.5px var(--ha-card-background, var(--card-background-color, #fff)); }
  .bmm { display: flex; justify-content: space-between; margin-top: 5px; font-size: 10px; line-height: 1;
    color: var(--secondary-text-color, #727272); }
`;

class AtmoGaugeCard extends HTMLElement {
  setConfig(config) {
    if (!config || !config.entity) throw new Error("atmo-gauge-card: entity is required");
    const min = Number(config.min ?? 0);
    const max = Number(config.max ?? 100);
    if (!(max > min)) throw new Error("atmo-gauge-card: max must be greater than min");
    this._config = { ...config, min, max, layout: config.layout === "bar" ? "bar" : "arc" };
    this._segs = (config.segments || [])
      .map((s) => ({ from: Number(s.from), color: String(s.color), label: s.label }))
      .sort((a, b) => a.from - b.from);
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.addEventListener("click", () =>
        this.dispatchEvent(
          new CustomEvent("hass-more-info", {
            bubbles: true,
            composed: true,
            detail: { entityId: this._config.entity },
          })
        )
      );
    }
    this._key = null;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const st = hass.states[this._config.entity];
    const key = st ? st.state + "|" + st.last_updated : "missing";
    if (key !== this._key) {
      this._key = key;
      this._render();
    }
  }

  getCardSize() {
    return this._config.layout === "bar" ? 1 : 3;
  }

  // Everything the two layouts need, worked out once.
  _model() {
    const c = this._config;
    const st = this._hass ? this._hass.states[c.entity] : undefined;
    const value = st ? parseFloat(st.state) : NaN;
    const ok = Number.isFinite(value);
    const frac = (x) => Math.min(1, Math.max(0, (x - c.min) / (c.max - c.min)));
    let text = "–";
    if (st) {
      if (!ok) text = st.state;
      else if (this._hass.formatEntityState) text = this._hass.formatEntityState(st);
      else text = st.state + (st.attributes.unit_of_measurement ? " " + st.attributes.unit_of_measurement : "");
    }
    const segs = this._segs.length ? this._segs : [{ from: c.min, color: "var(--primary-color)" }];
    const bands = segs
      .map((s, i) => ({
        a: i === 0 ? 0 : frac(s.from),
        b: i + 1 < segs.length ? frac(segs[i + 1].from) : 1,
        color: s.color,
      }))
      .filter((b) => b.b > b.a);
    let label;
    if (ok) for (const s of segs) if (value >= s.from) label = s.label;
    return {
      st,
      text,
      label,
      bands,
      pos: ok ? frac(value) : null,
      name: c.name || (st && st.attributes.friendly_name) || c.entity,
    };
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;
    const m = this._model();
    const body = this._config.layout === "bar" ? this._bar(m) : this._arc(m);
    this.shadowRoot.innerHTML = "<style>" + STYLE + "</style>" + body;
  }

  _arc(m) {
    const c = this._config;
    const cx = 60, cy = 58, r = 46;
    const pt = (f, rad) => {
      const a = Math.PI * f;
      return (cx - rad * Math.cos(a)).toFixed(2) + " " + (cy - rad * Math.sin(a)).toFixed(2);
    };
    const bands = m.bands
      .map(
        (b) =>
          '<path class="band" stroke="' + esc(b.color) + '" d="M ' + pt(b.a, r) +
          " A " + r + " " + r + " 0 0 1 " + pt(b.b, r) + '"/>'
      )
      .join("");
    let needle = "";
    if (m.pos !== null) {
      const [x1, y1] = pt(m.pos, 41.5).split(" ");
      const [x2, y2] = pt(m.pos, 54.5).split(" ");
      const line = 'x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"';
      needle = '<line class="needle-bg" ' + line + '/><line class="needle" ' + line + "/>";
    }
    // Shrink long values so they stay inside the arc.
    const size = Math.min(14, 60 / (Math.max(1, m.text.length) * 0.56));
    return (
      '<ha-card class="arc"><svg viewBox="0 0 120 92" role="img" aria-label="' +
      esc(m.name + ": " + m.text) + '">' + bands + needle +
      '<text class="val" x="60" y="57" font-size="' + size.toFixed(1) + '">' + esc(m.text) + "</text>" +
      '<text class="mm" x="14" y="71">' + esc(c.min) + "</text>" +
      '<text class="mm" x="106" y="71">' + esc(c.max) + "</text>" +
      '<text class="name" x="60" y="86">' + esc(m.name) + "</text>" +
      "</svg></ha-card>"
    );
  }

  _bar(m) {
    const c = this._config;
    const attrs = m.st ? m.st.attributes : {};
    const icon = '<ha-icon icon="' + esc(c.icon || attrs.icon || ICONS[attrs.device_class] || "mdi:gauge") + '"></ha-icon>';
    const segs = m.bands
      .map(
        (b) =>
          '<div class="seg" style="width:' + ((b.b - b.a) * 100).toFixed(2) + "%;background:" + esc(b.color) + '"></div>'
      )
      .join("");
    const marker =
      m.pos === null ? "" : '<div class="marker" style="left:' + (m.pos * 100).toFixed(2) + '%"></div>';
    const value = m.label ? m.text + " · " + m.label : m.text;
    return (
      '<ha-card class="bar"><div class="icon">' + icon + "</div>" +
      '<div class="info"><div class="bname">' + esc(m.name) + '</div><div class="bval">' + esc(value) + "</div></div>" +
      '<div class="scale"><div class="track"><div class="segs">' + segs + "</div>" + marker + "</div>" +
      '<div class="bmm"><span>' + esc(c.min) + "</span><span>" + esc(c.max) + "</span></div></div></ha-card>"
    );
  }
}

if (!customElements.get("atmo-gauge-card")) {
  customElements.define("atmo-gauge-card", AtmoGaugeCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "atmo-gauge-card",
    name: "Atmocube gauge",
    description: "Banded gauge that shows the start and end of its scale.",
  });
}
