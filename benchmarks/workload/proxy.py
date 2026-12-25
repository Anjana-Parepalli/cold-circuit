"""W0 workload proxy (CPython side). Synthetic: not game code. See EXPERIMENTS.md W0."""
import json, platform, statistics, sys, time
from collections import deque

M = 0xFFFFFFFF

def rng(seed):
    s = [seed & M]
    def nxt():
        s[0] = (s[0] * 1664525 + 1013904223) & M
        return s[0] >> 8
    return nxt

def setup(side, per_faction, seed):
    r = rng(seed)
    n = side * side
    wall = [r() % 100 < 18 for _ in range(n)]
    free = [i for i in range(n) if not wall[i]]
    for i in range(len(free) - 1, 0, -1):
        j = r() % (i + 1)
        free[i], free[j] = free[j], free[i]
    units = [(free[k], k % 3) for k in range(3 * per_faction)]
    deposits = free[3 * per_faction: 3 * per_faction + side // 2]
    return wall, units, deposits

def decide(side, wall, units, deposits, me, mobility=4, attack_range=3):
    occupied = [False] * (side * side)
    for pos, _ in units:
        occupied[pos] = True
    enemies = [(p % side, p // side) for p, f in units if f != me]
    deps = [(p % side, p // side) for p in deposits]
    best, action = -10**9, (0, 0)
    for idx, (start, f) in enumerate(units):
        if f != me:
            continue
        dist = {start: 0}
        queue = deque([start])
        while queue:
            cur = queue.popleft()
            d = dist[cur]
            x, y = cur % side, cur // side
            score = 0
            for ex, ey in enemies:
                m = abs(ex - x) + abs(ey - y)
                if m <= attack_range:
                    score += 12 - 5 * (m == 1)
                score -= m
            near = 10**6
            for dx, dy in deps:
                m = abs(dx - x) + abs(dy - y)
                if m < near:
                    near = m
            score -= 6 * near
            if score > best:
                best, action = score, (idx, cur)
            if d == mobility:
                continue
            for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                if 0 <= nx < side and 0 <= ny < side:
                    q = ny * side + nx
                    if q not in dist and not wall[q] and not occupied[q]:
                        dist[q] = d + 1
                        queue.append(q)
    nxt = list(units)
    nxt[action[0]] = (action[1], me)
    return action, nxt

def main():
    rows = []
    for side in (12, 16, 24, 32):
        for per in (4, 8, 12):
            means, checksum = [], 0
            for seed in range(1, 6):
                wall, units, deps = setup(side, per, seed)
                for me in range(3):
                    a, _ = decide(side, wall, units, deps, me)
                    checksum = (checksum * 31 + a[0] * 1009 + a[1]) & M
                count, t0 = 0, time.perf_counter()
                while time.perf_counter() - t0 < 0.2:
                    decide(side, wall, units, deps, count % 3)
                    count += 1
                means.append((time.perf_counter() - t0) / count * 1000)
            rows.append(dict(side=side, robots=per, ms=round(statistics.median(means), 5),
                             min_ms=round(min(means), 5), max_ms=round(max(means), 5), checksum=checksum))
    json.dump(dict(runtime="CPython " + platform.python_version(), machine=platform.machine(), rows=rows), sys.stdout, indent=1)

main()
