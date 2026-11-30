// Recordings strip for a Reolink camera (Home Assistant dashboard card).
//
// Shows the clips the camera recorded on one day as a row of chips, newest
// first, with arrows to move between days. Tapping a chip plays the clip in
// an overlay; "All" opens the camera in Home Assistant's media browser.
//
//   type: custom:kerair-recordings-card
//   entity: camera.entrance_entrance_fluent
//   stream: sub        # sub (default, lighter) or main (full resolution)
//
// Clips come from the Reolink integration's media source, i.e. from the
// camera's own storage. Loaded through `frontend: extra_module_url`.

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const TAG_ICONS = {
  Person: "mdi:walk",
  Vehicle: "mdi:car",
  Animal: "mdi:paw",
  Pet: "mdi:paw",
  Visitor: "mdi:doorbell",
  Package: "mdi:package-variant-closed",
  Motion: "mdi:motion-sensor",
};

const STYLE = `
  :host { display: block; }
  ha-card { padding: 10px 12px 12px; }
  .head { display: flex; align-items: center; gap: 6px; font-size: 14px; color: var(--primary-text-color); }
  .head ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); }
  .title { font-weight: 500; }
  .count { color: var(--secondary-text-color); font-size: 12px; }
  .spacer { flex: 1; }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
  .nav { width: 28px; height: 28px; border-radius: 50%; font-size: 18px; line-height: 28px; text-align: center; }
  .nav:hover:not([disabled]), .all:hover { background: var(--secondary-background-color); }
  .nav[disabled] { opacity: 0.3; cursor: default; }
  .day { min-width: 84px; text-align: center; font-size: 13px; }
  .all { padding: 4px 8px; border-radius: 14px; font-size: 12px; color: var(--primary-color); }
  .strip { display: flex; gap: 8px; overflow-x: auto; margin-top: 10px; padding-bottom: 2px; scrollbar-width: thin; }
  .chip { flex: none; display: flex; align-items: center; gap: 4px; padding: 6px 10px; border-radius: 16px;
    background: var(--secondary-background-color); font-size: 13px; white-space: nowrap; }
  .chip:hover { filter: brightness(0.95); }
  .chip.person { background: color-mix(in srgb, var(--primary-color) 18%, transparent); }
  .chip ha-icon { --mdc-icon-size: 16px; color: var(--secondary-text-color); }
  .chip.person ha-icon { color: var(--primary-color); }
  .dur { color: var(--secondary-text-color); font-size: 11px; }
  .note { margin-top: 10px; font-size: 13px; color: var(--secondary-text-color); }
`;

class KerairRecordingsCard extends HTMLElement {
  setConfig(config) {
    if (!config || !config.entity) throw new Error("kerair-recordings-card: entity is required");
    this._config = { stream: "sub", channel: 0, ...config };
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.addEventListener("click", (ev) => {
        const el = ev.target.closest("[data-act]");
        if (el && !el.disabled) this._act(el.dataset.act, el.dataset.i);
      });
    }
    this._state = "idle";
    this._days = [];
    this._clips = [];
    this._idx = -1;
  }

  set hass(hass) {
    this._hass = hass;
    if (this._state === "idle") {
      this._state = "loading";
      this._render();
      this._loadDays();
    }
  }

  getCardSize() {
    return 2;
  }

  disconnectedCallback() {
    this._close();
  }

  _browse(id) {
    return this._hass.callWS({ type: "media_source/browse_media", media_content_id: id });
  }

  async _loadDays() {
    try {
      const c = this._config;
      const ent = this._hass.entities[c.entity];
      const dev = ent && this._hass.devices[ent.device_id];
      this._entry = c.entry || (dev && dev.config_entries[0]);
      if (!this._entry) throw new Error("camera not found");
      const res = await this._browse(
        "media-source://reolink/RES|" + this._entry + "|" + c.channel + "|" + c.stream
      );
      this._days = (res.children || []).map((d) => d.media_content_id);
      this._idx = this._days.length - 1;
      if (this._idx < 0) {
        this._state = "empty";
        this._render();
        return;
      }
      await this._loadClips();
    } catch (err) {
      this._state = "error";
      this._render();
    }
  }

  async _loadClips() {
    const day = this._days[this._idx];
    this._state = "loading";
    this._render();
    try {
      const res = await this._browse(day);
      if (day !== this._days[this._idx]) return; // the user moved on meanwhile
      this._clips = (res.children || [])
        .filter((c) => c.can_play)
        .map((c) => {
          // Titles look like "03:29:52 0:00:35 Motion Person".
          const m = /^(\d\d:\d\d):\d\d\s+(\S+)\s*(.*)$/.exec(c.title) || [];
          const secs = (m[2] || "").split(":").reduce((t, p) => t * 60 + Number(p), 0);
          return {
            id: c.media_content_id,
            time: m[1] || c.title,
            dur: secs ? (secs >= 60 ? Math.floor(secs / 60) + "m " : "") + (secs % 60) + "s" : "",
            tags: (m[3] || "").split(/\s+/).filter(Boolean),
          };
        })
        .reverse();
      this._state = "ready";
    } catch (err) {
      this._state = "error";
    }
    this._render();
  }

  _dayLabel() {
    const day = this._days[this._idx];
    if (!day) return "";
    const [y, mo, d] = day.split("|").slice(-3).map(Number);
    const date = new Date(y, mo - 1, d);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diff = Math.round((today - date) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    const lang = (this._hass.locale && this._hass.locale.language) || undefined;
    return date.toLocaleDateString(lang, { weekday: "short", day: "numeric", month: "short" });
  }

  _render() {
    if (!this.shadowRoot) return;
    let body;
    if (this._state === "ready" && this._clips.length) {
      body =
        '<div class="strip">' +
        this._clips
          .map((c, i) => {
            const icons = c.tags
              .filter((t) => t !== "Motion" || c.tags.length === 1)
              .map((t) => '<ha-icon icon="' + (TAG_ICONS[t] || "mdi:video") + '" title="' + esc(t) + '"></ha-icon>')
              .join("");
            const person = c.tags.includes("Person") ? " person" : "";
            return (
              '<button class="chip' + person + '" data-act="play" data-i="' + i + '" title="' +
              esc(c.tags.join(", ")) + '">' + icons + "<span>" + esc(c.time) + "</span>" +
              '<span class="dur">' + esc(c.dur) + "</span></button>"
            );
          })
          .join("") +
        "</div>";
    } else {
      const text = {
        loading: "Loading recordings…",
        error: "Could not load recordings from the camera.",
        empty: "No recordings on the camera.",
        ready: "No recordings on this day.",
      }[this._state];
      body = '<div class="note">' + (text || "") + "</div>";
    }
    const count = this._state === "ready" ? this._clips.length + (this._clips.length === 1 ? " clip" : " clips") : "";
    const older = this._idx > 0 ? "" : " disabled";
    const newer = this._idx >= 0 && this._idx < this._days.length - 1 ? "" : " disabled";
    this.shadowRoot.innerHTML =
      "<style>" + STYLE + "</style><ha-card>" +
      '<div class="head"><ha-icon icon="mdi:history"></ha-icon><span class="title">Recordings</span>' +
      '<span class="count">' + count + '</span><span class="spacer"></span>' +
      '<button class="nav" data-act="older" title="Earlier day"' + older + ">‹</button>" +
      '<span class="day">' + esc(this._dayLabel()) + "</span>" +
      '<button class="nav" data-act="newer" title="Later day"' + newer + ">›</button>" +
      '<button class="all" data-act="all" title="Open in the media browser">All</button></div>' +
      body + "</ha-card>";
  }

  _act(act, i) {
    if (act === "older" || act === "newer") {
      this._idx += act === "older" ? -1 : 1;
      this._loadClips();
    } else if (act === "play") {
      this._play(Number(i));
    } else if (act === "all" && this._entry) {
      const id = "media-source://reolink/CAM|" + this._entry + "|" + this._config.channel;
      history.pushState(null, "", "/media-browser/browser/" + encodeURIComponent("playlist," + id));
      window.dispatchEvent(new CustomEvent("location-changed"));
    }
  }

  // ----- Player overlay (lives on document.body, above the dashboard) -----

  _close() {
    if (!this._ov) return;
    const video = this._ov.querySelector("video");
    video.pause();
    video.removeAttribute("src");
    video.load();
    document.removeEventListener("keydown", this._onKey);
    this._ov.remove();
    this._ov = null;
  }

  async _play(i) {
    const clip = this._clips[i];
    if (!clip) return;
    this._cur = i;
    if (!this._ov) {
      const btn =
        "font:inherit;color:#fff;background:rgba(255,255,255,.14);border:0;border-radius:18px;padding:8px 16px;cursor:pointer";
      const ov = document.createElement("div");
      ov.style.cssText =
        "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.88);display:flex;flex-direction:column;" +
        "align-items:center;justify-content:center;gap:12px;padding:16px;box-sizing:border-box;" +
        "font-family:var(--ha-font-family-body,sans-serif);color:#fff";
      ov.innerHTML =
        '<div data-r="title" style="font-size:15px"></div>' +
        '<video controls playsinline style="max-width:100%;max-height:calc(100vh - 150px);background:#000;border-radius:8px"></video>' +
        '<div data-r="msg" style="font-size:13px;opacity:.8;min-height:18px"></div>' +
        '<div style="display:flex;gap:10px">' +
        '<button data-r="earlier" style="' + btn + '">‹ Earlier</button>' +
        '<button data-r="later" style="' + btn + '">Later ›</button>' +
        '<button data-r="close" style="' + btn + '">Close</button></div>';
      ov.addEventListener("click", (ev) => {
        const r = ev.target.dataset && ev.target.dataset.r;
        if (ev.target === ov || r === "close") this._close();
        else if (r === "earlier") this._play(this._cur + 1);
        else if (r === "later") this._play(this._cur - 1);
      });
      this._onKey = (ev) => {
        if (ev.key === "Escape") this._close();
      };
      document.addEventListener("keydown", this._onKey);
      document.body.appendChild(ov);
      this._ov = ov;
    }
    const q = (r) => this._ov.querySelector('[data-r="' + r + '"]');
    const name = this._config.name || (this._hass.states[this._config.entity] || { attributes: {} }).attributes.friendly_name || "";
    q("title").textContent =
      [name, this._dayLabel(), clip.time, clip.dur, clip.tags.join(", ")].filter(Boolean).join(" · ");
    q("earlier").disabled = i >= this._clips.length - 1;
    q("later").disabled = i <= 0;
    q("earlier").style.opacity = q("earlier").disabled ? 0.35 : 1;
    q("later").style.opacity = q("later").disabled ? 0.35 : 1;
    q("msg").textContent = "Loading clip from the camera…";
    const video = this._ov.querySelector("video");
    try {
      const res = await this._hass.callWS({ type: "media_source/resolve_media", media_content_id: clip.id });
      if (!this._ov || this._cur !== i) return;
      // The camera sometimes refuses the first request; try once more before giving up.
      let retried = false;
      video.onerror = () => {
        if (!retried) {
          retried = true;
          setTimeout(() => {
            if (!this._ov || this._cur !== i) return;
            video.src = res.url;
            video.play().catch(() => {});
          }, 1500);
          return;
        }
        q("msg").textContent = "This clip could not be played here. Try “All” to open it in the media browser.";
      };
      video.onplaying = () => {
        q("msg").textContent = "";
      };
      video.src = res.url;
      video.play().catch(() => {});
    } catch (err) {
      if (this._ov) q("msg").textContent = "Could not fetch this clip from the camera.";
    }
  }
}

if (!customElements.get("kerair-recordings-card")) {
  customElements.define("kerair-recordings-card", KerairRecordingsCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "kerair-recordings-card",
    name: "Camera recordings",
    description: "A Reolink camera's recorded clips by day, with playback.",
  });
}
