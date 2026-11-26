/* Offline journey planner over network.json. Works in the browser and in Node (for tests). */
(function (root) {
  "use strict";

  const PLATFORM_CHANGE = 2;   // minutes to change platforms within a station
  const REVERSAL_COS = -0.3;   // sharper turn than this at a junction = different train
  // Common intermediate destinations shown on trains (where loops hide a terminus)
  const MID_TERMINI = { Central: ["Hainault", "Woodford"] };
  // Platform direction labels, only for lines whose TfL signage is consistent.
  // [label when heading towards the anchors, opposite label, anchor stations]
  const BOUNDS = {
    Bakerloo: ["Northbound", "Southbound", ["Harrow & Wealdstone"]],
    Victoria: ["Northbound", "Southbound", ["Walthamstow Central"]],
    Northern: ["Northbound", "Southbound", ["Edgware", "High Barnet", "Mill Hill East"]],
    Central: ["Eastbound", "Westbound", ["Epping", "Hainault"]],
    Piccadilly: ["Eastbound", "Westbound", ["Cockfosters"]],
    "Elizabeth line": ["Eastbound", "Westbound", ["Shenfield", "Abbey Wood"]],
    Jubilee: ["Eastbound", "Westbound", ["Stratford"]],
  };
  // Jubilee stations signed Northbound/Southbound rather than Eastbound/Westbound
  const JUBILEE_NS = new Set(["Stanmore", "Canons Park", "Queensbury", "Kingsbury", "Wembley Park", "Neasden",
    "Dollis Hill", "Willesden Green", "Kilburn", "West Hampstead", "Finchley Road", "Swiss Cottage",
    "St. John's Wood", "Baker Street"]);
  // Sub-surface lines: labels depend on the section of line (from TfL live-arrival pages)
  const BY_TERMINUS = {
    District: { E: ["Upminster", "Edgware Road"], W: ["Wimbledon", "Richmond", "Ealing Broadway"] },
    "Hammersmith & City": { E: ["Barking"], W: ["Hammersmith"] },
  };
  const CIRCLE_BRANCH = new Set(["Hammersmith", "Goldhawk Road", "Shepherd's Bush Market", "Wood Lane",
    "Latimer Road", "Ladbroke Grove", "Westbourne Park", "Royal Oak"]); // towards Edgware Road = Eastbound
  const CIRCLE_X = new Set(["Edgware Road", "Baker Street", "Great Portland Street",
    "Euston Square", "King's Cross St. Pancras", "Farringdon", "Barbican", "Moorgate", "Liverpool Street",
    "Tower Hill", "Monument", "Cannon Street", "Mansion House", "Blackfriars", "Temple", "Embankment",
    "Westminster", "St. James's Park", "Victoria", "Sloane Square", "South Kensington", "Gloucester Road"]);
  const CIRCLE_Y = new Set(["Bayswater", "Notting Hill Gate", "High Street Kensington"]); // north = Eastbound
  const MET_EW = new Set(["Great Portland Street", "Euston Square", "King's Cross St. Pancras", "Farringdon",
    "Barbican", "Moorgate", "Liverpool Street", "Aldgate", "Rayners Lane", "Eastcote", "Ruislip Manor",
    "Ruislip", "Ickenham", "Hillingdon", "Uxbridge"]);
  const MET_NORTH = ["Amersham", "Chesham", "Watford", "Uxbridge"];
  // Real through-services at junctions whose geometry looks like a reversal
  const ALLOWED_TURNS = [["Mildmay", "Shepherd's Bush", "Willesden Junction", "Kensal Rise"]];
  // Junction moves no train makes even though the geometry looks fine
  const BLOCKED_TURNS = [["Northern", "Elephant & Castle", "Kennington", "Nine Elms"],
    // Edgware Road District trains only run to/from Wimbledon
    ["District", "West Kensington", "Earl's Court", "High Street Kensington"],
    ["District", "Kensington (Olympia)", "Earl's Court", "High Street Kensington"]];

  function Router(net) {
    this.net = net;
    const S = net.stations;
    this.n = S.length;
    // projected km coordinates for geometry tests
    this.xy = S.map((s) => [s.x * 69.4, s.y * 111.2]);
    this.adj = S.map(() => []);           // [to, line, mins]
    this.lineAt = S.map(() => new Set());
    for (const [a, b, line, m] of net.edges) {
      this.adj[a].push([b, line, m]);
      this.adj[b].push([a, line, m]);
      this.lineAt[a].add(line);
      this.lineAt[b].add(line);
    }
    // junction stations per line (3+ neighbours on that line)
    this.junction = new Set();
    this.lineDeg = new Map();
    for (let i = 0; i < S.length; i++) {
      const deg = {};
      for (const [, l] of this.adj[i]) deg[l] = (deg[l] || 0) + 1;
      for (const l in deg) {
        if (deg[l] >= 3) this.junction.add(i + "|" + l);
        this.lineDeg.set(i + "|" + l, deg[l]);
      }
    }
    this.allowed = new Set();
    const byName = (n) => S.map((s, i) => (s.n === n ? i : -1)).filter((i) => i >= 0);
    this.blocked = new Set();
    for (const [l, a, b, c] of BLOCKED_TURNS)
      for (const x of byName(a)) for (const y of byName(b)) for (const z of byName(c)) {
        this.blocked.add(`${l}|${x}|${y}|${z}`); this.blocked.add(`${l}|${z}|${y}|${x}`);
      }
    for (const [l, a, b, c] of ALLOWED_TURNS)
      for (const x of byName(a)) for (const y of byName(b)) for (const z of byName(c)) {
        this.allowed.add(`${l}|${x}|${y}|${z}`); this.allowed.add(`${l}|${z}|${y}|${x}`);
      }
    this.walk = S.map(() => []);          // [to, mins]
    for (const [a, b, m] of net.transfers) {
      this.walk[a].push([b, m]);
      this.walk[b].push([a, m]);
    }
    // unique place names -> station indices
    this.places = new Map();
    S.forEach((s, i) => {
      if (!this.places.has(s.n)) this.places.set(s.n, []);
      this.places.get(s.n).push(i);
    });
  }

  Router.prototype.placeNames = function () {
    return [...this.places.keys()].sort((a, b) => a.localeCompare(b));
  };

  Router.prototype.linesAtPlace = function (name) {
    const out = new Set();
    for (const i of this.places.get(name) || []) for (const l of this.lineAt[i]) out.add(l);
    return [...out];
  };

  Router.prototype.isReversal = function (prev, s, t, line) {
    if (line && !this.junction.has(s + "|" + line)) return false;
    if (line && this.blocked.has(`${line}|${prev}|${s}|${t}`)) return true;
    if (line && this.allowed.has(`${line}|${prev}|${s}|${t}`)) return false;
    const [px, py] = this.xy[prev], [sx, sy] = this.xy[s], [tx, ty] = this.xy[t];
    const ax = sx - px, ay = sy - py, bx = tx - sx, by = ty - sy;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (!la || !lb) return false;
    return (ax * bx + ay * by) / (la * lb) < REVERSAL_COS;
  };

  // Tiny binary heap
  function Heap() { this.a = []; }
  Heap.prototype.push = function (x) {
    const a = this.a; a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]]; i = p;
    }
  };
  Heap.prototype.pop = function () {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  };

  /**
   * Plan a journey between two place names.
   * opts.changePenalty: extra minutes added per change when choosing (not shown in time).
   * opts.avoid: Set of line names to exclude.
   */
  Router.prototype.plan = function (fromName, toName, opts = {}) {
    const penalty = opts.changePenalty ?? 3;
    const avoid = opts.avoid || new Set();
    const lines = this.net.lines;
    const S0 = this.net.stations;
    const origins = this.places.get(fromName), dests = new Set(this.places.get(toName) || []);
    if (!origins || !dests.size || fromName === toName) return null;

    // States: "S,i" = standing at station i (o=1 if still at origin, before any ride)
    //         "R,i,line,prev" = on a train of `line` at i, having come from prev (-1 just boarded)
    const best = new Map(), back = new Map();
    const heap = new Heap();
    const push = (key, cost, time, from, info) => {
      const cur = best.get(key);
      if (cur && cur[0] <= cost) return;
      best.set(key, [cost, time]);
      back.set(key, [from, info]);
      heap.push([cost, time, key]);
    };
    for (const o of origins) push("S," + o + ",1", 0, 0, null, null);

    let goal = null;
    while (heap.a.length) {
      const [cost, time, key] = heap.pop();
      if (best.get(key)[0] < cost) continue;
      const p = key.split(",");
      const s = +p[1];
      if (p[0] === "S") {
        const atOrigin = p[2] === "1";
        if (dests.has(s) && !atOrigin) { goal = key; break; }
        for (const line of this.lineAt[s]) {
          if (avoid.has(line)) continue;
          const w = lines[line].w + (atOrigin ? 0 : PLATFORM_CHANGE);
          push(`R,${s},${line},-1`, cost + w + (atOrigin ? 0 : penalty), time + w, key, { board: line });
        }
        for (const [t, m] of this.walk[s]) {
          if (atOrigin && S0[t].n === S0[s].n) continue; // already an origin
          push(`S,${t},0`, cost + m + (atOrigin ? 0 : penalty / 2), time + m, key, { walk: m });
        }
      } else {
        const line = p[2], prev = +p[3];
        // alight
        push(`S,${s},0`, cost, time, key, { alight: line });
        for (const [t, l, m] of this.adj[s]) {
          if (l !== line || t === prev) continue;
          if (prev >= 0 && this.isReversal(prev, s, t, line)) continue;
          push(`R,${t},${line},${s}`, cost + m, time + m, key, { ride: m });
        }
      }
    }
    if (!goal) return null;

    // Reconstruct, keeping elapsed minutes at each state
    const chain = [];
    for (let k = goal; k; k = back.get(k)[0]) chain.push([k, back.get(k)[1], best.get(k)[1]]);
    chain.reverse();
    const S = this.net.stations;
    const legs = [];
    let cur = null, prevT = 0;
    for (const [k, info, t] of chain) {
      if (!info) { prevT = t; continue; }
      const s = +k.split(",")[1];
      if (info.board) {
        const w = lines[info.board].w;
        cur = { type: "ride", line: info.board, stops: [s], mins: 0, wait: w,
          change: Math.max(0, Math.round((t - prevT - w) * 10) / 10), start: prevT, dep: t };
      } else if (info.ride != null) {
        cur.stops.push(s); cur.mins += info.ride; cur.arr = t;
      } else if (info.alight) {
        if (cur && cur.stops.length > 1) legs.push(cur);
        cur = null;
      } else if (info.walk != null) {
        const from = +back.get(k)[0].split(",")[1];
        if (S[from].n !== S[s].n || info.walk > 0) {
          legs.push({ type: "walk", from, to: s, mins: info.walk, sameName: S[from].n === S[s].n, start: prevT, dep: prevT, arr: t });
        }
      }
      prevT = t;
    }
    for (const l of legs) {
      if (l.type === "ride") {
        l.from = l.stops[0]; l.to = l.stops[l.stops.length - 1];
        l.towards = this.towards(l.stops, l.line);
        // Circle trains loop round to terminate at Edgware Road
        if (l.line === "Circle" && !l.towards.length) l.towards = ["Edgware Road"];
        l.bound = this.bound(l.stops, l.line, l.towards);
        l.next = l.stops[1];
        l.mins = Math.round(l.mins);
      }
    }
    const rides = legs.filter((l) => l.type === "ride");
    return {
      from: fromName, to: toName, legs,
      minutes: Math.round(best.get(goal)[1]),
      waitTotal: legs.reduce((a, l) => a + (l.wait || 0), 0),
      changes: Math.max(0, rides.length - 1),
    };
  };

  /** Distance (stops) along `line` from each named anchor; cached. */
  Router.prototype.anchorDist = function (line, names) {
    const S = this.net.stations;
    const key = line + "|" + names.join(",");
    this._ad = this._ad || {};
    if (!this._ad[key]) {
      this._ad[key] = names.map((name) => {
        const d = new Map(), q = [];
        S.forEach((st, i) => { if (st.n === name && this.lineAt[i].has(line)) { d.set(i, 0); q.push(i); } });
        while (q.length) {
          const c = q.shift();
          for (const [t, l] of this.adj[c]) if (l === line && !d.has(t)) { d.set(t, d.get(c) + 1); q.push(t); }
        }
        return d;
      });
    }
    return this._ad[key];
  };

  /** true if the first hop of `stops` moves towards any of the anchors, null if unknown */
  Router.prototype.headingTo = function (stops, line, names) {
    let toward = false, known = false;
    for (const d of this.anchorDist(line, names)) {
      const x = d.get(stops[0]), y = d.get(stops[1]);
      if (x == null || y == null) continue;
      known = true;
      if (y < x) toward = true;
    }
    return known ? toward : null;
  };

  /** Platform direction (e.g. "Southbound") as signed at the boarding station, or null. */
  Router.prototype.bound = function (stops, line, towards) {
    const S = this.net.stations;
    const here = S[stops[0]].n;
    const [ax, ay] = this.xy[stops[0]], [bx, by] = this.xy[stops[1]];
    const pick = (cond, yes, no) => (cond == null ? null : cond ? yes : no);

    if (BOUNDS[line]) {
      const b = BOUNDS[line];
      const t = this.headingTo(stops, line, b[2]);
      if (line === "Jubilee" && JUBILEE_NS.has(here)) return pick(t, "Southbound", "Northbound");
      return pick(t, b[0], b[1]);
    }
    if (BY_TERMINUS[line]) {
      const m = BY_TERMINUS[line];
      const e = towards.some((n) => m.E.includes(n)), w = towards.some((n) => m.W.includes(n));
      return e && !w ? "Eastbound" : w && !e ? "Westbound" : null;
    }
    if (line === "Circle") {
      if (CIRCLE_Y.has(here)) return by > ay ? "Eastbound" : "Westbound";
      const onBranch = CIRCLE_BRANCH.has(here) || (here === "Paddington" && this.lineAt[stops[0]].has("Hammersmith & City"));
      if (onBranch) return pick(this.headingTo(stops, line, ["Edgware Road"]), "Eastbound", "Westbound");
      if (here === "Paddington") return by > ay ? "Eastbound" : "Westbound"; // west side of the loop
      if (CIRCLE_X.has(here)) return bx > ax ? "Eastbound" : "Westbound";
      return null;
    }
    if (line === "Metropolitan") {
      if (MET_EW.has(here)) return bx > ax ? "Eastbound" : "Westbound";
      return pick(this.headingTo(stops, line, MET_NORTH), "Northbound", "Southbound");
    }
    return null;
  };

  /** Termini a train could be heading for, beyond the end of a ride. */
  Router.prototype.towards = function (stops, line) {
    const S = this.net.stations;
    const mid = MID_TERMINI[line] || [];
    const ends = new Set();
    const path = new Set(stops);
    let budget = 5000;
    const dfs = (p, c) => {
      if (--budget < 0) return;
      if (c !== stops[stops.length - 1] && mid.includes(S[c].n)) ends.add(S[c].n);
      let moved = false;
      for (const [t, l] of this.adj[c]) {
        if (l !== line || t === p || this.isReversal(p, c, t, line)) continue;
        moved = true;
        if (path.has(t)) continue;
        path.add(t); dfs(c, t); path.delete(t);
      }
      if (!moved) ends.add(S[c].n);
    };
    dfs(stops[stops.length - 2], stops[stops.length - 1]);
    return [...ends];
  };

  /** Nearest places to a lat/lon (for the GPS button). */
  Router.prototype.nearest = function (lat, lon, k = 3) {
    const q = [lon * 69.4, lat * 111.2];
    const seen = new Map();
    this.net.stations.forEach((s, i) => {
      const d = Math.hypot(this.xy[i][0] - q[0], this.xy[i][1] - q[1]);
      if (!seen.has(s.n) || seen.get(s.n) > d) seen.set(s.n, d);
    });
    return [...seen.entries()].sort((a, b) => a[1] - b[1]).slice(0, k).map(([n, d]) => ({ name: n, km: d }));
  };

  if (typeof module !== "undefined" && module.exports) module.exports = Router;
  else root.Router = Router;
})(this);
