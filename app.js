/* UI for the offline Tube planner */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dark = matchMedia("(prefers-color-scheme: dark)");

  const store = {
    get(k, d) { try { const v = localStorage.getItem("tp." + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("tp." + k, JSON.stringify(v)); } catch (e) { /* private mode etc. */ } },
  };

  let R, NET;
  const state = { from: store.get("from", null), to: store.get("to", null), mode: store.get("mode", "fast") };
  let recentPlaces = store.get("recentPlaces", []);
  let recentTrips = store.get("recentTrips", []);

  function colour(line) {
    const c = NET.lines[line].c;
    return dark.matches && c === "#000000" ? "#c9ced6" : c;
  }
  function textOn(hex) {
    const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? "#111" : "#fff";
  }
  const clock = (t0, mins) => new Date(t0 + Math.round(mins) * 60000)
    .toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const fmtMin = (m) => {
    const r = Math.round(m * 2) / 2;
    return (Math.floor(r) || (r % 1 ? "" : "0")) + (r % 1 ? "½" : "");
  };
  function lineLabel(l) {
    const m = NET.lines[l].m;
    if (m === "overground") return l + " line";
    if (m === "tube") return l + " line";
    if (l === "Tram") return "Tram";
    return l;
  }

  // ---------- boot ----------
  fetch("network.json").then((r) => r.json()).then((net) => {
    NET = net; R = new Router(net);
    if (state.from && !R.places.has(state.from)) state.from = null;
    if (state.to && !R.places.has(state.to)) state.to = null;
    render();
  }).catch(() => {
    $("main").innerHTML = '<div class="card empty"><b>Couldn\'t load the network</b>Open the app once while online so it can save itself for offline use.</div>';
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").then(() => {
      navigator.serviceWorker.ready.then(() => { $("status").textContent = "offline ready"; });
    }).catch(() => {});
  }

  // ---------- header controls ----------
  $("fromBtn").onclick = () => openPicker("from");
  $("toBtn").onclick = () => openPicker("to");
  $("swap").onclick = () => { [state.from, state.to] = [state.to, state.from]; save(); render(); };
  $("mFast").onclick = () => { state.mode = "fast"; save(); render(); };
  $("mFew").onclick = () => { state.mode = "few"; save(); render(); };

  function save() {
    store.set("from", state.from); store.set("to", state.to); store.set("mode", state.mode);
  }

  // ---------- picker ----------
  let picking = null;
  const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[.'’]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
  let index = null;

  function openPicker(which) {
    picking = which;
    if (!index) index = R.placeNames().map((n) => ({ n, k: norm(n), lines: R.linesAtPlace(n) }));
    $("q").value = "";
    $("sheet").classList.add("open");
    renderOptions("");
    setTimeout(() => $("q").focus(), 50);
  }
  function closePicker() { $("sheet").classList.remove("open"); $("q").blur(); }
  $("cancel").onclick = closePicker;
  $("q").oninput = (e) => renderOptions(e.target.value);
  $("q").onkeydown = (e) => {
    if (e.key === "Enter") { const first = $("results").querySelector(".opt[data-n]"); if (first) first.click(); }
  };

  function optHTML(p, sub) {
    const dots = p.lines.map((l) => `<i style="background:${colour(l)}"></i>`).join("");
    return `<button class="opt" data-n="${esc(p.n)}"><span class="nm">${esc(p.n)}${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</span><span class="dots">${dots}</span></button>`;
  }

  function renderOptions(q) {
    const k = norm(q);
    let html = "";
    if (!k) {
      html += `<button class="opt gps" id="gpsBtn"><span class="nm">📍 Nearest station</span></button>`;
      const rec = recentPlaces.filter((n) => R.places.has(n)).map((n) => index.find((p) => p.n === n));
      if (rec.length) html += `<div class="sect">Recent</div>` + rec.map((p) => optHTML(p)).join("");
      html += `<div class="sect">All stations</div>` + index.map((p) => optHTML(p)).join("");
    } else {
      const words = k.split(" ");
      const scored = [];
      for (const p of index) {
        if (!words.every((w) => p.k.includes(w))) continue;
        let s = 0;
        if (p.k.startsWith(k)) s += 3;
        if (p.k.split(" ").some((w) => w.startsWith(words[0]))) s += 1;
        scored.push([s, p]);
      }
      scored.sort((a, b) => b[0] - a[0] || a[1].n.localeCompare(b[1].n));
      html = scored.length ? scored.slice(0, 60).map(([, p]) => optHTML(p)).join("")
        : `<div class="empty">No stations match “${esc(q)}”</div>`;
    }
    $("results").innerHTML = html;
    $("results").scrollTop = 0;
    const g = $("gpsBtn");
    if (g) g.onclick = useGPS;
  }
  $("results").addEventListener("click", (e) => {
    const b = e.target.closest(".opt[data-n]");
    if (b) choose(b.dataset.n);
  });

  function choose(name) {
    state[picking] = name;
    recentPlaces = [name, ...recentPlaces.filter((n) => n !== name)].slice(0, 6);
    store.set("recentPlaces", recentPlaces);
    save(); closePicker(); render();
    if (picking === "from" && !state.to) setTimeout(() => openPicker("to"), 200);
  }

  function useGPS() {
    const g = $("gpsBtn");
    if (!navigator.geolocation) { g.querySelector(".nm").textContent = "Location not available"; return; }
    g.querySelector(".nm").textContent = "📍 Finding you…";
    navigator.geolocation.getCurrentPosition((pos) => {
      const near = R.nearest(pos.coords.latitude, pos.coords.longitude, 4);
      let html = `<div class="sect">Nearest to you</div>`;
      html += near.map((x) => optHTML(index.find((p) => p.n === x.name),
        x.km < 1 ? `${Math.round(x.km * 1000)} m away` : `${x.km.toFixed(1)} km away`)).join("");
      g.outerHTML = html;
    }, () => { g.querySelector(".nm").textContent = "📍 Couldn't get your location"; },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  // ---------- results ----------
  function render() {
    for (const w of ["from", "to"]) {
      const el = $(w + "Val");
      el.textContent = state[w] || "Choose station";
      el.classList.toggle("ph", !state[w]);
    }
    $("mFast").classList.toggle("on", state.mode === "fast");
    $("mFew").classList.toggle("on", state.mode === "few");
    if (!R) return;
    const main = $("main");

    if (!state.from || !state.to) {
      main.innerHTML = recentTripsHTML() || `<div class="card empty"><b>Where are you going?</b>Pick two stations. Everything works with no signal.</div>`;
      bindRecent();
      return;
    }
    if (state.from === state.to) {
      main.innerHTML = `<div class="card empty"><b>Same station</b>Choose a different destination.</div>`;
      return;
    }
    const j = R.plan(state.from, state.to, { changePenalty: state.mode === "few" ? 15 : 3 });
    if (!j) {
      main.innerHTML = `<div class="card empty"><b>No route found</b>Try a nearby station.</div>`;
      return;
    }
    const trip = state.from + "→" + state.to;
    recentTrips = [trip, ...recentTrips.filter((t) => t !== trip)].slice(0, 5);
    store.set("recentTrips", recentTrips);

    const S = NET.stations;
    const t0 = Math.floor(Date.now() / 60000) * 60000;
    const rides = j.legs.filter((l) => l.type === "ride");
    const chips = rides.map((l) => {
      const c = colour(l.line), ink = textOn(c);
      return `<span class="chip" style="background:${c};color:${ink}">${esc(l.line)}${l.bound ? `<span class="cb">${esc(l.bound)}</span>` : ""}</span>`;
    }).join("");
    const onTrain = rides.reduce((a, l) => a + Math.max(1, Math.round(l.arr) - Math.round(l.dep)), 0);
    const changing = rides.reduce((a, l) => a + (l.change || 0), 0);
    const walking = j.legs.filter((l) => l.type === "walk").reduce((a, l) => a + l.mins, 0);

    let legsHTML = "";
    j.legs.forEach((l, i) => {
      const c = l.type === "ride" ? colour(l.line) : "var(--muted)";
      const isFirst = i === 0;
      const prev = j.legs[i - 1];
      // station row (skip if previous walk already ended here with a within-station change)
      const tm = `<span class="tm">${l.type === "ride" ? "dep " + clock(t0, l.dep) : clock(t0, l.dep)}</span>`;
      if (isFirst || l.type === "ride" || !(prev && prev.type === "ride")) {
        legsHTML += `<li class="leg"><div class="rail ${l.type === "walk" ? "walk" : ""}" style="--c:${c}"><div class="dot"></div></div><div class="stn"><span>${esc(S[l.from].n)}</span>${tm}</div></li>`;
      } else {
        legsHTML += `<li class="leg"><div class="rail walk" style="--c:${c}"><div class="dot" style="--c:${colour(prev.line)}"></div></div><div class="stn"><span>${esc(S[l.from].n)}</span>${tm}</div></li>`;
      }
      let body;
      if (l.type === "ride") {
        const n = l.stops.length - 1;
        const tw = l.towards && l.towards.length ? ` towards ${esc(l.towards.slice(0, 3).join(" / "))}` : "";
        const lc = colour(l.line);
        const plat = l.bound ? `<span class="bound" style="background:${lc};color:${textOn(lc)}">${esc(l.bound)}</span>` : "";
        body = `<span class="ln">${esc(lineLabel(l.line))}</span>${plat}<br>${tw ? tw.trim().replace(/^towards/, "Towards") + "<br>" : ""}` +
          `<span class="nx">Next stop: ${esc(S[l.next].n)}</span><br>` +
          `Avg wait ~${fmtMin(l.wait)} min${l.change >= 1 ? ` · ~${fmtMin(l.change)} min to change platform` : ""}<br>` +
          `${n} stop${n === 1 ? "" : "s"} · ${Math.max(1, Math.round(l.arr) - Math.round(l.dep))} min on the train`;
        if (n > 1) {
          body += `<br><button class="more" data-i="${i}">Show stops</button><ul class="stops" id="stops${i}" hidden>` +
            l.stops.slice(1, -1).map((s) => `<li>${esc(S[s].n)}</li>`).join("") + `</ul>`;
        }
      } else if (l.sameName) {
        body = `Change here · about ${l.mins} min walk between platforms`;
      } else {
        body = `Walk to ${esc(S[l.to].n)} · about ${l.mins} min`;
      }
      legsHTML += `<li class="leg"><div class="rail ${l.type === "walk" ? "walk" : ""}" style="--c:${c}"></div><div class="body">${body}</div></li>`;
    });
    const last = j.legs[j.legs.length - 1];
    const lc = last.type === "ride" ? colour(last.line) : "var(--muted)";
    legsHTML += `<li class="leg"><div class="rail" style="--c:transparent"><div class="dot" style="--c:${lc}"></div></div><div class="stn"><span>${esc(S[last.to].n)}</span><span class="tm">arr ${clock(t0, j.minutes)}</span></div></li>`;

    main.innerHTML = `
      <div class="card">
        <div class="summary"><span class="big">${j.minutes} min</span>
          <span class="eta">Est. arrival <b>${clock(t0, j.minutes)}</b></span></div>
        <div class="meta2">Leave ${clock(t0, 0)} · arrive ${clock(t0, j.minutes)} · ${j.changes === 0 ? "no changes" : j.changes + " change" + (j.changes > 1 ? "s" : "")}</div>
        <div class="meta2">~${fmtMin(j.waitTotal)} min avg wait · ${onTrain} min on the train${changing >= 1 ? ` · ~${fmtMin(changing)} min changing` : ""}${walking ? ` · ~${walking} min walking` : ""}</div>
        <div class="chips">${chips}</div>
      </div>
      <div class="card"><ul class="legs">${legsHTML}</ul>
        <div class="note">Times assume you leave now and use average waits, not live departures. Check TfL status for closures before you travel.</div></div>
      <div class="card" id="mapwrap"><svg id="map" xmlns="http://www.w3.org/2000/svg"></svg>
        <button class="mapbtn" id="fitBtn">Fit route</button></div>`;
    main.querySelectorAll("button.more").forEach((b) => {
      b.onclick = () => {
        const ul = $("stops" + b.dataset.i);
        ul.hidden = !ul.hidden;
        b.textContent = ul.hidden ? "Show stops" : "Hide stops";
      };
    });
    drawMap(j);
  }

  function recentTripsHTML() {
    const trips = recentTrips.map((t) => t.split("→")).filter(([a, b]) => R.places.has(a) && R.places.has(b));
    if (!trips.length) return "";
    return `<div class="card recent"><h3>Recent journeys</h3>` + trips.map(([a, b]) =>
      `<button data-a="${esc(a)}" data-b="${esc(b)}">${esc(a)} <span class="arr">→</span> ${esc(b)}</button>`).join("") + `</div>`;
  }
  function bindRecent() {
    $("main").querySelectorAll(".recent button").forEach((b) => {
      b.onclick = () => { state.from = b.dataset.a; state.to = b.dataset.b; save(); render(); };
    });
  }

  // ---------- map ----------
  const KX = Math.cos(51.5 * Math.PI / 180);
  const P = (x, y) => [x * KX * 1000, -y * 1000];

  function drawMap(j) {
    const svg = $("map");
    const S = NET.stations;
    const parts = [];
    const fade = dark.matches ? 0.28 : 0.22;
    // network background, grouped per line
    const byLine = {};
    for (const [l, pts] of NET.shapes) (byLine[l] = byLine[l] || []).push(pts);
    for (const l in byLine) {
      const d = byLine[l].map((pts) => "M" + pts.map((p) => P(p[0], p[1]).map((v) => v.toFixed(2)).join(" ")).join("L")).join("");
      parts.push(`<path d="${d}" fill="none" stroke="${colour(l)}" stroke-opacity="${fade}" stroke-width="1.4" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`);
    }
    // route
    const pts = [];
    for (const l of j.legs) {
      const seq = l.type === "ride" ? l.stops : [l.from, l.to];
      const d = "M" + seq.map((s) => P(S[s].x, S[s].y).map((v) => v.toFixed(2)).join(" ")).join("L");
      const c = l.type === "ride" ? colour(l.line) : (dark.matches ? "#fff" : "#333");
      parts.push(`<path d="${d}" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" ${l.type === "walk" ? 'stroke-dasharray="2 9"' : ""}/>`);
      seq.forEach((s) => pts.push(s));
    }
    const ink = dark.matches ? "#e8ecf3" : "#121826";
    const bg = dark.matches ? "#151b26" : "#fff";
    const key = new Set([j.legs[0].from, ...j.legs.map((l) => l.to)]);
    for (const s of new Set(pts)) {
      const [x, y] = P(S[s].x, S[s].y);
      const big = key.has(s);
      parts.push(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${big ? 6 : 3}" fill="${bg}" stroke="${ink}" stroke-width="${big ? 2.5 : 1.5}" vector-effect="non-scaling-stroke" class="${big ? "big" : ""}"/>`);
    }
    const labels = [...key].map((s) => {
      const [x, y] = P(S[s].x, S[s].y);
      return `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" data-x="${x}" data-y="${y}" font-size="12" font-weight="600" fill="${ink}" stroke="${bg}" stroke-width="3" paint-order="stroke">${esc(S[s].n)}</text>`;
    });
    svg.innerHTML = `<g id="mg">${parts.join("")}</g><g id="lbl">${labels.join("")}</g>`;

    // fit to route
    const xs = pts.map((s) => P(S[s].x, S[s].y));
    let minX = Math.min(...xs.map((p) => p[0])), maxX = Math.max(...xs.map((p) => p[0]));
    let minY = Math.min(...xs.map((p) => p[1])), maxY = Math.max(...xs.map((p) => p[1]));
    const fit = () => {
      const w = svg.clientWidth || 340, h = svg.clientHeight || 300;
      let bw = Math.max(maxX - minX, 2), bh = Math.max(maxY - minY, 2);
      const pad = 0.18;
      bw *= 1 + 2 * pad; bh *= 1 + 2 * pad;
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      if (bw / bh > w / h) bh = bw * h / w; else bw = bh * w / h;
      view = { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh };
      apply();
    };
    let view;
    function apply() {
      svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
      // keep labels a constant on-screen size, offset to the right of the dot
      const k = view.w / (svg.clientWidth || 340);
      svg.querySelectorAll("#lbl text").forEach((t) => {
        t.setAttribute("font-size", 12 * k);
        t.setAttribute("stroke-width", 3 * k);
        const wEst = t.textContent.length * 7 * k;
        const flip = +t.dataset.x + 9 * k + wEst > view.x + view.w;
        t.setAttribute("text-anchor", flip ? "end" : "start");
        t.setAttribute("x", +t.dataset.x + (flip ? -9 : 9) * k);
        t.setAttribute("y", +t.dataset.y + 4 * k);
      });
      svg.querySelectorAll("circle").forEach((c) => c.setAttribute("r", (c.classList.contains("big") ? 6 : 3) * k));
    }
    fit();
    $("fitBtn").onclick = fit;

    // pan & pinch zoom
    const ptrs = new Map();
    let start = null;
    const toSvg = (cx, cy) => {
      const r = svg.getBoundingClientRect();
      return [view.x + (cx - r.left) / r.width * view.w, view.y + (cy - r.top) / r.height * view.h];
    };
    svg.onpointerdown = (e) => {
      svg.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      start = { view: { ...view }, ptrs: new Map(ptrs) };
    };
    svg.onpointermove = (e) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const r = svg.getBoundingClientRect();
      const a = [...start.ptrs.values()], b = [...ptrs.values()];
      if (b.length === 1 && a.length === 1) {
        view.x = start.view.x - (b[0][0] - a[0][0]) / r.width * start.view.w;
        view.y = start.view.y - (b[0][1] - a[0][1]) / r.height * start.view.h;
      } else if (b.length >= 2 && a.length >= 2) {
        const d0 = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]);
        const d1 = Math.hypot(b[0][0] - b[1][0], b[0][1] - b[1][1]);
        const s = Math.min(8, Math.max(0.05, d0 / d1));
        const m0 = [(a[0][0] + a[1][0]) / 2, (a[0][1] + a[1][1]) / 2];
        const m1 = [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
        const fx = (m0[0] - r.left) / r.width, fy = (m0[1] - r.top) / r.height;
        const ax = start.view.x + fx * start.view.w, ay = start.view.y + fy * start.view.h;
        view.w = start.view.w * s; view.h = start.view.h * s;
        view.x = ax - ((m1[0] - r.left) / r.width) * view.w;
        view.y = ay - ((m1[1] - r.top) / r.height) * view.h;
      }
      apply();
    };
    const up = (e) => { ptrs.delete(e.pointerId); start = { view: { ...view }, ptrs: new Map(ptrs) }; };
    svg.onpointerup = svg.onpointercancel = up;
    svg.onwheel = (e) => {
      e.preventDefault();
      const [ax, ay] = toSvg(e.clientX, e.clientY);
      const s = Math.exp(e.deltaY * 0.0015);
      view.x = ax - (ax - view.x) * s; view.y = ay - (ay - view.y) * s; view.w *= s; view.h *= s;
      apply();
    };
  }

  dark.addEventListener && dark.addEventListener("change", render);
})();
