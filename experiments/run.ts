/** Headless experiment runner: `node experiments/run.ts <plan> [...plans]`. Runs only committed code and writes one new file per plan. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, platform, release } from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { keyed } from "../cloud/keyed.ts";
import { MAP_NAMES } from "../engine/maps.ts";
import { seeded } from "../engine/rng.ts";
import { type Job, type Row, assertCoverage, play, summarise } from "./metrics.ts";
import { type Cell, PLANS } from "./plans.ts";

const INPUTS = ["engine", "ai", "match", "cloud", "experiments", "package.json", "package-lock.json", "EXPERIMENTS.md"];
const git = (...args: string[]) => execFileSync("git", args).toString().trim();
/** The exact committed inputs of a run. Throws when anything in them is not committed. */
export function provenance() {
  const dirty = git("status", "--porcelain", "--untracked-files=all", "--", ...INPUTS);
  if (dirty) throw new Error(`Commit these first, then run again:\n${dirty}`);
  return { commit: git("rev-parse", "HEAD"), lockfile: createHash("sha256").update(readFileSync("package-lock.json")).digest("hex") };
}

const rotate = <T>(seats: T[], by: number) => seats.map((_, i) => seats[(i + by) % seats.length]);
export function jobsFor(cells: Cell[]): Job[] {
  return cells.flatMap((c, cell) => {
    const turns = new Set(c.seats).size === 1 ? [0] : c.seats.map((_, k) => k), out: Job[] = [];
    for (let seed = c.seeds[0]; seed < c.seeds[1]; seed++) for (const map of c.maps === "every" ? MAP_NAMES : [MAP_NAMES[seed % MAP_NAMES.length]]) for (const turn of turns) out.push({ cell, map, seed, turn });
    return out;
  });
}

function keyFrom(seed: number): Uint8Array { return createHash("sha256").update(`experiment|${seed}`).digest(); }

async function runPlan(name: string) {
  const cells = PLANS[name]?.(), started = performance.now(), before = provenance(), workers = Math.min(8, cpus().length);
  if (!cells) throw new Error(`Unknown plan ${name}. Known: ${Object.keys(PLANS).join(", ")}`);
  const jobs = jobsFor(cells), done: { job: Job; row: Row }[] = [];
  await Promise.all(Array.from({ length: workers }, (_, lane) => new Promise<void>((ok, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { name, jobs: jobs.filter((_, j) => j % workers === lane) } });
    w.on("message", (m: { job: Job; row: Row }) => done.push(m)).on("error", fail).on("exit", (code) => (code === 0 ? ok() : fail(new Error(`Worker ${lane} stopped with code ${code}`))));
  })));
  assertCoverage(jobs, done.map((d) => d.job));
  const after = provenance();
  if (after.commit !== before.commit || after.lockfile !== before.lockfile) throw new Error("The code changed during the run");
  const order = (d: { job: Job }) => [d.job.cell, MAP_NAMES.indexOf(d.job.map), d.job.seed, d.job.turn];
  done.sort((a, b) => { const x = order(a), y = order(b), i = x.findIndex((v, k) => v !== y[k]); return i < 0 ? 0 : x[i] - y[i]; });
  const out = {
    plan: name, ...before, command: `node experiments/run.ts ${name}`, at: new Date().toISOString(), wallSeconds: Math.round((performance.now() - started) / 1000), workers,
    machine: { node: process.version, v8: process.versions.v8, os: `${platform()} ${release()}`, cpu: cpus()[0].model },
    cells: cells.map((c, i) => { const rows = done.filter((d) => d.job.cell === i).map((d) => d.row); return { name: c.name, seats: c.seats, seeds: c.seeds, maps: c.maps ?? "by seed", chance: c.chance ?? "seeded", config: c.cfg, summary: summarise(rows, c.cfg), rows }; }),
  };
  const file = `benchmarks/results/${name}-${out.at.replace(/[-:]|\.\d+/g, "")}.json`;
  writeFileSync(file, JSON.stringify(out), { flag: "wx" });
  console.log(`\n${name}: ${jobs.length} matches in ${out.wallSeconds} s at ${before.commit.slice(0, 7)} → ${file}`);
  for (const c of out.cells) { const s = c.summary; console.log(`  ${c.name.padEnd(28)} n ${s.matches} | rounds ${s.medianRounds} (${s.roundsP10} to ${s.roundsP90}) | HQ ${s.hqSharePct}% of ${s.eliminations} | stalemate ${s.stalematePct}% | factories in ${s.matchesWithFactoryPct}% | wins of decided ${JSON.stringify(s.winPctOfDecided)}`); }
}

if (!isMainThread) {
  const { name, jobs } = workerData as { name: string; jobs: Job[] }, cells = PLANS[name]();
  for (const job of jobs) { const c = cells[job.cell]; parentPort!.postMessage({ job, row: play(c.cfg, c.chance === "keyed" ? keyed(keyFrom(job.seed)) : seeded(job.seed), job, rotate(c.seats, job.turn)) }); }
} else if (import.meta.main) {
  if (!existsSync("experiments/run.ts")) throw new Error("Run this from the project folder");
  if (process.argv.length < 3) throw new Error(`Name a plan: ${Object.keys(PLANS).join(", ")}`);
  for (const name of process.argv.slice(2)) await runPlan(name);
}
