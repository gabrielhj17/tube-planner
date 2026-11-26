const Router = require(process.argv[2] + '/router.js');
const net = require(process.argv[2] + '/network.json');
const r = new Router(net);
const S = net.stations;
const fmt = (j) => j ? `${j.minutes}m, ${j.changes} chg: ` + j.legs.map(l => l.type === 'walk' ? `walk ${l.mins}m→${S[l.to].n}` : `${l.line} ${S[l.from].n}→${S[l.to].n} (${l.stops.length-1} stops, ${l.mins}m${(l.towards.length?" towards "+l.towards.join("/"):"")})`).join(' | ') : 'NO ROUTE';
const cases = [["Brixton","Walthamstow Central"],["Heathrow Terminal 5","King's Cross St. Pancras"],["Morden","High Barnet"],["Ealing Broadway","Epping"],["Oxford Circus","Canary Wharf"],["Paddington","Liverpool Street"],["Wimbledon","Edgware Road"],["Stratford","Richmond"],["Bank","Lewisham"],["Camden Town","Brixton"],["Euston","Battersea Power Station"],["Hammersmith","Barking"],["Clapham Junction","Highbury & Islington"],["Wimbledon","New Addington"],["Uxbridge","Amersham"],["Shepherd's Bush","Bethnal Green"],["Kennington","Mornington Crescent"],["Euston","Mornington Crescent"],["Bank","Monument"],["Reading","Abbey Wood"],["Watford Junction","Euston"],["North Greenwich","Royal Victoria"]];
for (const [a,b] of cases) {
  if (!r.places.has(a)||!r.places.has(b)) { console.log('MISSING NAME', a, b, [...r.places.keys()].filter(n=>n.startsWith(a.slice(0,4))||n.startsWith(b.slice(0,4)))); continue; }
  console.log(`${a} → ${b}: ${fmt(r.plan(a,b))}`);
  const f = r.plan(a,b,{changePenalty:12}); console.log(`   fewer changes: ${fmt(f)}`);
}
// line traversal check: from each station, ride without changing; union must cover the line
for (const line of Object.keys(net.lines)) {
  const st = new Set(); net.edges.forEach(e => { if (e[2]===line){st.add(e[0]);st.add(e[1]);} });
  let bad = [];
  for (const a of st) { // every neighbour pair (a,b) must be extendable both ways at least once
  }
  // reachability from each station using rule
  const reach = (s0) => { const seen=new Set([s0]); const q=[[s0,-1]]; const vis=new Set();
    while(q.length){const [s,p]=q.pop(); for(const [t,l] of r.adj[s]){ if(l!==line||t===p) continue; if(p>=0&&r.isReversal(p,s,t)) continue; const k=s+','+t; if(vis.has(k)) continue; vis.add(k); seen.add(t); q.push([t,s]);}} return seen; };
  const all = new Set(); for (const s of st) { const R=reach(s); if (R.size < 2) bad.push(S[s].n); }
  // check that each consecutive edge triple used by end-to-end runs is allowed: list reversal triples
  const rev=[]; for (const s of st){ const nb=r.adj[s].filter(x=>x[1]===line).map(x=>x[0]); for(const a of nb) for(const b of nb) if(a<b && r.isReversal(a,s,b)) rev.push(`${S[a].n}-${S[s].n}-${S[b].n}`);}
  if (rev.length) console.log(`[${line}] blocked turns: ${rev.join('; ')}`);
}
