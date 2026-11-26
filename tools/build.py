"""Build compact network.json for the offline tube planner from OSM-derived data.

Usage: python3 -I build.py <tfl_stations.json> <tfl_lines.json> <out.json>
"""
import json, math, re, sys

YEAR = 2026
st_path, ln_path, out_path = sys.argv[1:4]
stations = json.load(open(st_path))["features"]
segments = json.load(open(ln_path))["features"]

LINES = {
    "Bakerloo": ("#B36305", "tube"), "Central": ("#E32017", "tube"),
    "Circle": ("#FFD300", "tube"), "District": ("#00782A", "tube"),
    "Hammersmith & City": ("#F3A9BB", "tube"), "Jubilee": ("#A0A5A9", "tube"),
    "Metropolitan": ("#9B0056", "tube"), "Northern": ("#000000", "tube"),
    "Piccadilly": ("#003688", "tube"), "Victoria": ("#0098D4", "tube"),
    "Waterloo & City": ("#95CDBA", "tube"), "Elizabeth line": ("#6950A1", "elizabeth"),
    "DLR": ("#00A4A7", "dlr"), "Liberty": ("#61686B", "overground"),
    "Lioness": ("#F1B41C", "overground"), "Mildmay": ("#437EC1", "overground"),
    "Suffragette": ("#39B97A", "overground"), "Weaver": ("#972861", "overground"),
    "Windrush": ("#EF4D5E", "overground"), "Tram": ("#5FB526", "tram"),
    "IFS Cloud Cable Car": ("#E21836", "cable"),
}
RENAME = {"Tramlink": "Tram"}
# Average wait when boarding (≈ half the off-peak headway), minutes
WAIT = {"tube": 2.5, "elizabeth": 3, "dlr": 3, "overground": 5, "tram": 4, "cable": 3}
# (dwell minutes, km per minute) for run-time estimates
# Calibrated against typical end-to-end journey times
SPEED = {"tube": (0.5, 0.75), "elizabeth": (0.6, 1.0), "dlr": (0.4, 0.65),
         "overground": (0.6, 0.62), "tram": (0.3, 0.4), "cable": (0, 0.25)}
LINE_SPEED = {"District": (0.5, 0.6), "Circle": (0.5, 0.6), "Hammersmith & City": (0.5, 0.6),
              "Metropolitan": (0.5, 0.8)}
SKIP_SNAP = {"BatterseaExtension"}


def speed(line):
    return LINE_SPEED.get(line) or SPEED[LINES[line][1]]
OVERGROUND = [
    ("BakerlooDC", "Lioness"), ("WatfordJ", "Lioness"), ("EustonSpur", "Lioness"),
    ("NorthLonLine", "Mildmay"), ("WestLonLine", "Mildmay"), ("DistRichmond", "Mildmay"),
    ("WestBrompton", "Mildmay"), ("ClaphamJunctionCombo", "Mildmay"),
    ("Goblin", "Suffragette"), ("BarkingExt", "Suffragette"),
    ("LeaValleyLine", "Weaver"), ("ChingfordSpur", "Weaver"), ("EnfieldTownSpur", "Weaver"),
    ("LivStBeth", "Weaver"),
    ("EastLon", "Windrush"), ("SouthLonLine", "Windrush"), ("CrystalPSpur", "Windrush"),
    ("EmersonPark", "Liberty"), ("Olympia", "Mildmay"),
]
# Specific station pairs whose Overground line differs from the segment's group
OG_PAIR = {frozenset(["910GCLPHMJ1", "910GWNDSWRD"]): "Windrush",
           frozenset(["910GCNNB", "910GDALS"]): "Windrush"}
# Out-of-station / cross-name interchanges: (name A, name B, walk minutes)
WALKS = [
    ("Bank", "Monument", 5), ("Euston", "Euston Square", 5), ("White City", "Wood Lane", 4),
    ("Tower Hill", "Tower Gateway", 4), ("Hackney Central", "Hackney Downs", 5),
    ("Walthamstow Central", "Walthamstow Queens Road", 6), ("Dalston Junction", "Dalston Kingsland", 5),
    ("Seven Sisters", "South Tottenham", 6), ("Woolwich Arsenal", "Woolwich", 5),
    ("Bow Road", "Bow Church", 4), ("Battersea Power Station", "Battersea Park", 7),
    ("North Greenwich", "Emirates Greenwich Peninsula", 4),
    ("Royal Victoria", "Emirates Royal Docks", 3), ("Moorgate", "Liverpool Street", 4),
    ("Canary Wharf", "Heron Quays", 4), ("Canary Wharf", "West India Quay", 5),
]
SAME_NAME_WALK = 5   # e.g. Hammersmith (two stations), Canary Wharf Jubilee↔Elizabeth


def norm(name):
    return re.sub(r"\s*\((Rail|DLR|DLR \d|Tram|Underground)\)$", "", name).strip()


def active(entry):
    if entry.get("limited"):
        return False
    if "closed" in entry and (entry["closed"] == 9999 or entry["closed"] <= YEAR):
        return False
    return entry.get("opened", 0) <= YEAR


def km(coords):
    t = 0
    for (x1, y1), (x2, y2) in zip(coords, coords[1:]):
        t += math.hypot((x2 - x1) * 69.4, (y2 - y1) * 111.2)
    return t


def flatten(geom):
    return geom["coordinates"] if geom["type"] == "LineString" else [c for part in geom["coordinates"] for c in part]


sid = {f["properties"]["id"]: f for f in stations}
for f in stations:  # alternate IDs used by Overground segments
    for k in ("altmodeid", "altmodeid2"):
        if f["properties"].get(k):
            sid[f["properties"][k]] = f
sid["910GHROW"] = sid["910GHROWDC"]
canon = {k: f["properties"]["id"] for k, f in sid.items()}
# Edges not served in normal timetable
BLOCK = {(frozenset(["940GZZLUECT", "940GZZLUKOY"]), "District")}


def xy_km(c):
    return (c[0] * 69.4, c[1] * 111.2)


def snap(line_name, coords, tol=0.25):
    """Stations of line_name lying on the polyline, ordered along it -> [(id, along_km)]."""
    pts = [xy_km(c) for c in coords]
    cum = [0.0]
    for a, b in zip(pts, pts[1:]):
        cum.append(cum[-1] + math.dist(a, b))
    hits = []
    for f in stations:
        if not any(RENAME.get(x["name"], x["name"]) == line_name and active(x) for x in f["properties"]["lines"]):
            continue
        q = xy_km(f["geometry"]["coordinates"])
        best = (tol, None)
        for i, (a, b) in enumerate(zip(pts, pts[1:])):
            dx, dy = b[0] - a[0], b[1] - a[1]
            L2 = dx * dx + dy * dy or 1e-12
            t = max(0, min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2))
            d = math.dist(q, (a[0] + t * dx, a[1] + t * dy))
            if d < best[0]:
                best = (d, cum[i] + t * math.sqrt(L2))
        if best[1] is not None:
            hits.append((f["properties"]["id"], best[1]))
    return sorted(hits, key=lambda h: h[1])
edges = {}       # (a,b,line) -> minutes
shapes = []      # [line, [[x,y]...]]
for seg in segments:
    pid = seg["properties"]["id"]
    for e in seg["properties"]["lines"]:
        name = RENAME.get(e["name"], e["name"])
        if name == "London Overground":
            name = next((v for k, v in OVERGROUND if pid.startswith(k)), None)
        if name not in LINES or not active(e):
            continue
        coords = flatten(seg["geometry"])
        mode = LINES[name][1]
        dwell, spd = speed(name)
        if "start_sid" not in e:
            shapes.append([name, [[round(x, 4), round(y, 4)] for x, y in coords]])
            if name == "Elizabeth line" or pid in SKIP_SNAP:
                continue  # built from ELIZABETH sequence below
            hits = snap(name, coords)
            for (a, da), (b, db) in zip(hits, hits[1:]):
                key = tuple(sorted([a, b])) + (name,)
                edges[key] = min(edges.get(key, 99), round(dwell + (db - da) / spd, 1))
            continue
        a = e["start_sid"]
        for b in (e.get("end_sid"), e.get("otend_sid"), e.get("ot2end_sid")):
            if not b:
                continue
            if a not in sid or b not in sid:
                print("skip", pid, a, b)
                continue
            a2, b2 = canon[a], canon[b]
            if a2 == b2 or (frozenset([a2, b2]), name) in BLOCK:
                continue
            ln = OG_PAIR.get(frozenset([a, b]), name) if mode == "overground" else name
            dwell, spd = speed(ln)
            pa, pb = sid[a]["geometry"]["coordinates"], sid[b]["geometry"]["coordinates"]
            straight = math.hypot((pb[0] - pa[0]) * 69.4, (pb[1] - pa[1]) * 111.2)
            dist = max(straight, min(km(coords), straight * 1.6))
            mins = round(dwell + dist / spd, 1)
            key = tuple(sorted([a2, b2])) + (ln,)
            edges[key] = min(edges.get(key, 99), mins)
        shapes.append([name, [[round(x, 4), round(y, 4)] for x, y in coords]])

ELIZABETH = [
    ["Reading", "Twyford", "Maidenhead", "Taplow", "Burnham", "Slough", "Langley", "Iver",
     "West Drayton", "Hayes & Harlington", "Southall", "Hanwell", "West Ealing", "Ealing Broadway",
     "Acton Main Line", "Paddington", "Bond Street", "Tottenham Court Road", "Farringdon",
     "Liverpool Street", "Whitechapel", "Stratford", "Maryland", "Forest Gate", "Manor Park",
     "Ilford", "Seven Kings", "Goodmayes", "Chadwell Heath", "Romford", "Gidea Park",
     "Harold Wood", "Brentwood", "Shenfield"],
    ["Whitechapel", "Canary Wharf", "Custom House", "Woolwich", "Abbey Wood"],
    ["Hayes & Harlington", "Heathrow Terminals 2 & 3", "Heathrow Terminal 4"],
    ["Heathrow Terminals 2 & 3", "Heathrow Terminal 5"],
]
# Northern line Battersea extension (geometry snapping picks up Oval instead of Kennington)
SEQUENCES = [("Northern", ["Kennington", "Nine Elms", "Battersea Power Station"])]
# Extra same-track services the segment data assigns to only one line
EXTRA = [("Canonbury", "Highbury & Islington", "Windrush")]


def by_name(name, line):
    cands = [f for f in stations if norm(f["properties"]["name"]) == name]
    on = [f for f in cands if any(RENAME.get(x["name"], x["name"]) == line for x in f["properties"]["lines"])]
    on.sort(key=lambda f: "LL" not in f["properties"]["id"])
    pick = (on or cands)
    assert pick, name
    return pick[0]["properties"]["id"]


def add_pair(a, b, line):
    dwell, spd = speed(line)
    pa, pb = sid[a]["geometry"]["coordinates"], sid[b]["geometry"]["coordinates"]
    dist = math.dist(xy_km(pa), xy_km(pb)) * 1.15
    key = tuple(sorted([a, b])) + (line,)
    edges[key] = min(edges.get(key, 99), round(dwell + dist / spd, 1))


for seq in ELIZABETH:
    ids_ = [by_name(n, "Elizabeth line") for n in seq]
    for a, b in zip(ids_, ids_[1:]):
        add_pair(a, b, "Elizabeth line")
for line, seq in SEQUENCES:
    ids_ = [by_name(n, line) for n in seq]
    for a, b in zip(ids_, ids_[1:]):
        add_pair(a, b, line)
for a, b, line in EXTRA:
    add_pair(by_name(a, "Mildmay"), by_name(b, "Mildmay"), line)

used = {a for a, b, _ in edges} | {b for a, b, _ in edges}
ids = sorted(used)
idx = {s: i for i, s in enumerate(ids)}
groups = {}
out_st = []
for s in ids:
    p = sid[s]["properties"]
    x, y = sid[s]["geometry"]["coordinates"]
    nm = norm(p["name"])
    groups.setdefault(nm, []).append(idx[s])
    out_st.append({"n": nm, "z": p.get("zone", ""), "x": round(x, 5), "y": round(y, 5)})

transfers = []
for nm, members in groups.items():
    for i in members:
        for j in members:
            if i < j:
                transfers.append([i, j, SAME_NAME_WALK])
for a, b, m in WALKS:
    for i in groups.get(a, []):
        for j in groups.get(b, []):
            transfers.append([i, j, m])
missing = [w for w in WALKS if w[0] not in groups or w[1] not in groups]

# simplify shapes: drop points closer than ~40 m
def simp(pts):
    o = [pts[0]]
    for p in pts[1:-1]:
        if math.hypot((p[0] - o[-1][0]) * 69.4, (p[1] - o[-1][1]) * 111.2) > 0.04:
            o.append(p)
    o.append(pts[-1])
    return o

out = {
    "lines": {k: {"c": v[0], "m": v[1], "w": WAIT[v[1]]} for k, v in LINES.items()},
    "stations": out_st,
    "edges": [[idx[a], idx[b], ln, m] for (a, b, ln), m in sorted(edges.items())],
    "transfers": transfers,
    "shapes": [[ln, simp(p)] for ln, p in shapes if len(p) > 1],
}
json.dump(out, open(out_path, "w"), separators=(",", ":"))
print(f"{len(out_st)} stations, {len(out['edges'])} edges, {len(transfers)} transfers; missing walks: {missing}")
