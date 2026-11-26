const Router = require(process.argv[2] + '/router.js');
const net = require(process.argv[2] + '/network.json');
const r = new Router(net); const names = r.placeNames();
console.log('places', names.length);
let t0 = Date.now(), fail = [], n = 0, maxT = 0;
for (let i = 0; i < names.length; i += 7) for (let j = 0; j < names.length; j += 3) {
  if (i === j) continue; const t = Date.now(); const res = r.plan(names[i], names[j]); maxT = Math.max(maxT, Date.now() - t); n++;
  if (!res) fail.push(names[i] + ' → ' + names[j]);
}
console.log(`${n} journeys in ${Date.now()-t0}ms (max ${maxT}ms), failures: ${fail.length}`, fail.slice(0, 10));
const j = r.plan("Shepherd's Bush", "Bethnal Green"); console.log(j.legs.map(l => l.towards));
console.log(r.plan("Paddington", "Hammersmith").legs.map(l=>[l.line,l.towards]));
console.log(r.nearest(51.5226, -0.1571));
