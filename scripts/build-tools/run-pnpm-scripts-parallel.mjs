import { spawn } from "node:child_process";
import process from "node:process";
import readline from "node:readline";
import { resolveLocalWorkers } from "../dev-slot.ts";

// Runs package scripts of the current package in parallel (capped locally via
// `resolveLocalWorkers()` so multi-target Vite builds do not peg a laptop;
// full parallelism on CI). Each output line is prefixed with its script name.
// When one fails, the others are stopped and the exit code is 1.
//
// Usage: node scripts/build-tools/run-pnpm-scripts-parallel.mjs <script> [...scripts]

const scripts = process.argv.slice(2);
if (scripts.length === 0) {
  process.stderr.write(
    "Usage: node scripts/build-tools/run-pnpm-scripts-parallel.mjs <script> [...scripts]\n",
  );
  process.exit(1);
}

const maxConcurrent = Math.max(
  1,
  Math.min(scripts.length, resolveLocalWorkers() ?? scripts.length),
);
const children = new Set();
let failed = false;

// Each script runs in its own process group, so stopping it also stops the
// build it started.
function stop(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    for (const child of children) stop(child, signal);
    process.exit(1);
  });
}

function forward(stream, target, prefix) {
  readline
    .createInterface({ input: stream, crlfDelay: Infinity })
    .on("line", (line) => target.write(`${prefix} ${line}\n`));
}

function runScript(script) {
  return new Promise((resolveRun) => {
    const started = Date.now();
    const prefix = `[${script}]`;
    const child = spawn("pnpm", ["run", "--silent", script], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    children.add(child);
    forward(child.stdout, process.stdout, prefix);
    forward(child.stderr, process.stderr, prefix);
    child.once("error", (error) => {
      process.stderr.write(`${prefix} ${error.message}\n`);
    });
    child.once("close", (code, signal) => {
      children.delete(child);
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (code === 0) {
        process.stderr.write(`${prefix} done in ${seconds} s\n`);
      } else if (!failed) {
        failed = true;
        process.stderr.write(
          `${prefix} failed (${signal ?? `exit ${code}`}) after ${seconds} s; stopping the other builds.\n`,
        );
        for (const other of children) stop(other, "SIGTERM");
      }
      resolveRun();
    });
  });
}

let nextIndex = 0;
async function worker() {
  while (!failed && nextIndex < scripts.length) {
    const script = scripts[nextIndex++];
    await runScript(script);
  }
}

await Promise.all(Array.from({ length: maxConcurrent }, () => worker()));
process.exitCode = failed ? 1 : 0;
