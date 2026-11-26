# Tube Planner: offline London route planner

A small web app that plans journeys across the Tube, DLR, Overground (all six named lines), Elizabeth line, Trams and the cable car. It runs entirely on your phone once installed, with no signal, ads or tracking.

## Put it on GitHub Pages

1. Create a new public repo on GitHub, e.g. `tube`.
2. Upload everything in this folder to the repo root (keep the `icons/` folder).
3. In the repo go to **Settings → Pages**, set **Source** to "Deploy from a branch", choose `main` and `/ (root)`, then **Save**.
4. After a minute it's live at `https://<your-username>.github.io/tube/`.

## Install it on your iPhone

1. Open that URL in **Safari** (not Chrome).
2. Tap **Share → Add to Home Screen → Add**.
3. **Open it once from the new home-screen icon while you have signal.** iOS gives home-screen apps their own storage, so this first launch is what saves it for offline use. You'll see "offline ready" in the top-right corner.

From then on it works underground with no signal.

## Updating

If you change any file, bump `VERSION` in `sw.js` (e.g. `tube-v2`), then push. The phone picks up the new version the next time you open the app with signal.

## Files

| File | What it is |
|---|---|
| `index.html` | Page layout and styles |
| `app.js` | Interface: station search, results, map, nearest station |
| `router.js` | Route planner (Dijkstra over the network, with junction rules) |
| `network.json` | 490 stations, 615 track links, interchanges, map geometry |
| `sw.js` | Service worker that saves everything for offline use |
| `tools/` | Python script that builds `network.json`, plus Node tests |

## How it works

- **Data:** station positions and track come from OpenStreetMap (via Oliver O'Brien's TubeCreature dataset). `tools/build.py` turns them into a graph, splits the Overground into Lioness, Mildmay, Suffragette, Weaver, Windrush and Liberty, and adds walking interchanges such as Bank–Monument.
- **Times:** estimated from track distance with per-line speeds and dwell times, plus an average wait when boarding. Calibrated against typical journeys (e.g. Brixton → Walthamstow Central ≈ 37 min ride).
- **Junctions:** the router won't let you "stay on" a train through a junction where no train actually goes (e.g. Camden Town from the Bank branch to the Charing Cross branch). That's also how it works out the "towards …" destination for each leg.

## Limitations

- No live data: it doesn't know about delays, closures, engineering works or step-free access.
- Times are estimates, typically within a few minutes of TfL's.

Network data © OpenStreetMap contributors, ODbL.
