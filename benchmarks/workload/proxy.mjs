// W0 workload proxy (Node side). Synthetic: not game code. Mirrors proxy.py. See EXPERIMENTS.md W0.
const rng = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s >>> 8; }; };

function setup(side, per, seed) {
  const r = rng(seed), n = side * side;
  const wall = Array.from({ length: n }, () => r() % 100 < 18);
  const free = [];
  for (let i = 0; i < n; i++) if (!wall[i]) free.push(i);
  for (let i = free.length - 1; i > 0; i--) { const j = r() % (i + 1); [free[i], free[j]] = [free[j], free[i]]; }
  const units = Array.from({ length: 3 * per }, (_, k) => ({ pos: free[k], f: k % 3 }));
  return { wall, units, deposits: free.slice(3 * per, 3 * per + Math.floor(side / 2)) };
}

const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];
function decide(side, wall, units, deposits, me, mobility = 4, range = 3) {
  const occupied = new Uint8Array(side * side);
  for (const u of units) occupied[u.pos] = 1;
  const enemies = units.filter((u) => u.f !== me).map((u) => [u.pos % side, Math.floor(u.pos / side)]);
  const deps = deposits.map((p) => [p % side, Math.floor(p / side)]);
  let best = -1e9, ai = 0, ap = 0;
  units.forEach((unit, idx) => {
    if (unit.f !== me) return;
    const dist = new Map([[unit.pos, 0]]);
    const queue = [unit.pos];
    for (let h = 0; h < queue.length; h++) {
      const cur = queue[h], d = dist.get(cur), x = cur % side, y = Math.floor(cur / side);
      let score = 0;
      for (const [ex, ey] of enemies) {
        const m = Math.abs(ex - x) + Math.abs(ey - y);
        if (m <= range) score += 12 - 5 * (m === 1 ? 1 : 0);
        score -= m;
      }
      let near = 1e6;
      for (const [dx, dy] of deps) { const m = Math.abs(dx - x) + Math.abs(dy - y); if (m < near) near = m; }
      score -= 6 * near;
      if (score > best) { best = score; ai = idx; ap = cur; }
      if (d === mobility) continue;
      for (let k = 0; k < 4; k++) {
        const nx = x + DX[k], ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= side || ny >= side) continue;
        const q = ny * side + nx;
        if (!dist.has(q) && !wall[q] && !occupied[q]) { dist.set(q, d + 1); queue.push(q); }
      }
    }
  });
  const next = units.slice();
  next[ai] = { pos: ap, f: me };
  return { ai, ap, next };
}

const rows = [];
for (const side of [12, 16, 24, 32]) for (const per of [4, 8, 12]) {
  const means = []; let checksum = 0;
  for (let seed = 1; seed <= 5; seed++) {
    const { wall, units, deposits } = setup(side, per, seed);
    for (let me = 0; me < 3; me++) {
      const a = decide(side, wall, units, deposits, me);
      checksum = (Math.imul(checksum, 31) + a.ai * 1009 + a.ap) >>> 0;
    }
    const w0 = performance.now();
    while (performance.now() - w0 < 50) decide(side, wall, units, deposits, 0);
    let count = 0; const t0 = performance.now();
    while (performance.now() - t0 < 200) { decide(side, wall, units, deposits, count % 3); count++; }
    means.push((performance.now() - t0) / count);
  }
  means.sort((a, b) => a - b);
  rows.push({ side, robots: per, ms: +means[2].toFixed(5), min_ms: +means[0].toFixed(5), max_ms: +means[4].toFixed(5), checksum });
}
console.log(JSON.stringify({ runtime: "Node " + process.version, machine: process.arch, rows }, null, 1));
