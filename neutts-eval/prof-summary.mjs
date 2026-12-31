// node prof-summary.mjs FILE.cpuprofile [N]: top functions by self time
import fs from 'node:fs';
const p = JSON.parse(fs.readFileSync(process.argv[2])), N = +process.argv[3] || 40;
const self = new Map(), byId = new Map(p.nodes.map(n => [n.id, n]));
const dt = p.timeDeltas, total = dt.reduce((a, b) => a + b, 0);
for (let i = 0; i < p.samples.length; i++) {
  const n = byId.get(p.samples[i]); const k = n.callFrame.functionName || '(anon ' + n.callFrame.url + ')';
  self.set(k, (self.get(k) || 0) + (dt[i] || 0));
}
const rows = [...self].sort((a, b) => b[1] - a[1]).slice(0, N);
for (const [k, v] of rows) console.log((100 * v / total).toFixed(1).padStart(5) + '%  ' + (v / 1000).toFixed(0).padStart(7) + ' ms  ' + k);
