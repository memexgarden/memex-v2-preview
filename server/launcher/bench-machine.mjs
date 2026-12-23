#!/usr/bin/env node
// The whole self-hosted backend in a plain OrbStack Linux machine (no
// Docker), installed with its own Linux installer, with production's limits
// per service. The normal local stack and its data stay untouched.
import { Effect } from "effect";
import { io } from "./io.mjs";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { buildBenchBundle } from "./bench-machine-bundle.mjs";
import {
  BENCH_MACHINE_DISK,
  BENCH_MACHINE_DISTRO,
  BENCH_MACHINE_NAME,
  BENCH_NET_DELAY_MS,
  BENCH_PORT_OFFSET,
} from "./bench-machine-profile.mjs";
import { renderBenchOverrides } from "./bench-machine-units.mjs";
import { localDevelopmentEnvironmentEffect } from "./config.mjs";

const launcherDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(launcherDir, "../..");
const benchHome = path.join(repoRoot, ".cache/native-backend-bench");
const machineEnvFile = "/etc/memex/memex.env";
const machineHome = "/var/lib/memex";
const snapshotsDir = "/var/lib/memex-snapshots";
const publicUrl = `http://localhost:${8088 + BENCH_PORT_OFFSET}`;
const gatewayUrl = `http://127.0.0.1:${54321 + BENCH_PORT_OFFSET}`;

const log = (line) => process.stdout.write(`[bench] ${line}\n`);

function run(command, args, { input, inherit = false, env, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: inherit
        ? "inherit"
        : [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => (stdout += chunk));
    child.stderr?.on("data", (chunk) => (stderr += chunk));
    if (input !== undefined) child.stdin.end(input);
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve(stdout);
      else {
        reject(
          new Error(
            `${command} ${args.join(" ")} exited with ${code}${stderr ? `:\n${stderr.slice(-2000)}` : ""}`,
          ),
        );
      }
    });
  });
}

function inMachine(args, options) {
  return run(
    "orbctl",
    ["run", "-m", BENCH_MACHINE_NAME, "-u", "root", ...args],
    options,
  );
}

const machineState = Effect.fnUntraced(function* () {
  const machines = JSON.parse(
    yield* io(() => run("orbctl", ["list", "-f", "json"])),
  );
  return (
    machines.find((machine) => machine.name === BENCH_MACHINE_NAME)?.state ??
    null
  );
});

const ensureMachineRunning = Effect.fnUntraced(function* () {
  const status = (yield* io(() =>
    run("orbctl", ["status"]).catch(() => ""),
  )).trim();
  if (status !== "Running") {
    log("Starting OrbStack...");
    yield* io(() => run("orbctl", ["start"]));
  }
  const state = yield* machineState();
  if (state === null) {
    log(
      `Creating OrbStack machine ${BENCH_MACHINE_NAME} (${BENCH_MACHINE_DISTRO})...`,
    );
    yield* io(() =>
      run("orbctl", [
        "create",
        "--disk",
        BENCH_MACHINE_DISK,
        BENCH_MACHINE_DISTRO,
        BENCH_MACHINE_NAME,
      ]),
    );
  } else if (state !== "running") {
    log(`Starting machine ${BENCH_MACHINE_NAME}...`);
    yield* io(() => run("orbctl", ["start", BENCH_MACHINE_NAME]));
  }
});

const machineDisk = Effect.fnUntraced(function* () {
  const source = (yield* io(() =>
    inMachine(["findmnt", "-no", "SOURCE", "/"]),
  )).trim();
  const partition = source.replace(/\[.*$/, "");
  const parent = (yield* io(() =>
    inMachine(["lsblk", "-no", "PKNAME", partition]),
  )).trim();
  return `/dev/${parent || path.basename(partition)}`;
});

const waitForGateway = Effect.fnUntraced(function* () {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const ready = yield* io((signal) =>
      fetch(`${gatewayUrl}/auth/v1/health`, { signal }).then(
        (response) => response.status < 500,
        () => false,
      ),
    );
    if (ready) return;
    yield* Effect.sleep(1000);
  }
  return yield* Effect.fail(
    new Error(
      `The gateway at ${gatewayUrl} is not ready after 180 s. See: orb -m ${BENCH_MACHINE_NAME} -u root journalctl -u 'memex-*'`,
    ),
  );
});

function parseNetDelay(args) {
  const index = args.indexOf("--net-delay-ms");
  if (index === -1) return BENCH_NET_DELAY_MS;
  const value = Number(args[index + 1]);
  if (!Number.isFinite(value) || value < 0 || value > 1000) {
    throw new Error("--net-delay-ms expects a number from 0 to 1000.");
  }
  return value;
}

const up = Effect.fnUntraced(function* (args) {
  yield* ensureMachineRunning();
  yield* io(() => mkdir(benchHome, { recursive: true, mode: 0o700 }));
  const { bundleDir, releaseId } = yield* buildBenchBundle({
    repoRoot,
    benchHome,
    rebuild: args.includes("--rebuild"),
    run,
    log,
  });
  const stageDir = path.join(benchHome, "stage");
  yield* io(() => rm(stageDir, { recursive: true, force: true }));
  yield* io(() => mkdir(stageDir, { recursive: true, mode: 0o700 }));
  yield* Effect.ensuring(
    Effect.gen(function* () {
      const files = renderBenchOverrides({
        disk: yield* machineDisk(),
        netDelayMs: parseNetDelay(args),
      });
      for (const [name, content] of Object.entries(files)) {
        yield* io(() =>
          writeFile(path.join(stageDir, name), content, { mode: 0o600 }),
        );
      }
      log(`Installing release ${releaseId} with the self-hosted installer...`);
      yield* io(() =>
        inMachine(
          [
            "sh",
            path.join(launcherDir, "bench-machine-provision.sh"),
            bundleDir,
            releaseId,
            stageDir,
            publicUrl,
            String(BENCH_PORT_OFFSET),
          ],
          { inherit: true },
        ),
      );
    }),
    io(() => rm(stageDir, { recursive: true, force: true })),
  );
  yield* waitForGateway();
  log(`Ready.
  Public origin: ${publicUrl}
  API:           ${gatewayUrl}
Run a tool against the bench:
  pnpm run bench:run -- pnpm run eval:search ...`);
});

// The machine's env file, copied for Mac tools: they reach every service on
// OrbStack's localhost forward at the same ports.
const benchToolEnvironment = Effect.fnUntraced(function* () {
  const envFile = path.join(benchHome, "machine.env");
  yield* io(() => mkdir(benchHome, { recursive: true, mode: 0o700 }));
  const contents = yield* io(() => inMachine(["cat", machineEnvFile]));
  yield* io(() =>
    writeFile(envFile, contents, {
      mode: 0o600,
    }),
  );
  return yield* localDevelopmentEnvironmentEffect({
    homeDir: benchHome,
    envFile,
  });
});

const snapshot = Effect.fnUntraced(function* ([action, name = "baseline"]) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) {
    return yield* Effect.fail(
      new Error('A snapshot name uses letters, digits, ".", "_" or "-".'),
    );
  }
  const target = `${snapshotsDir}/${name}`;
  if (action === "list") {
    process.stdout.write(
      yield* io(() =>
        inMachine(["sh", "-c", `ls -1 ${snapshotsDir} 2>/dev/null || true`]),
      ),
    );
    return;
  }
  if (action !== "save" && action !== "restore") {
    return yield* Effect.fail(
      new Error("Usage: snapshot <save|restore|list> [name]"),
    );
  }
  // btrfs copies with --reflink share blocks, so a snapshot costs no disk
  // until the data changes. The env file holds the secrets the data needs.
  const script =
    action === "save"
      ? `rm -rf ${target} && mkdir -p ${target} && cp -a --reflink=always ${machineHome} ${target}/memex && cp -a ${machineEnvFile} ${target}/memex.env`
      : `test -d ${target}/memex && rm -rf ${machineHome} && cp -a --reflink=always ${target}/memex ${machineHome} && cp -a ${target}/memex.env ${machineEnvFile}`;
  log(`${action === "save" ? "Saving" : "Restoring"} snapshot ${name}...`);
  yield* io(() => inMachine(["systemctl", "stop", "memex.target"]));
  yield* Effect.ensuring(
    io(() => inMachine(["sh", "-c", `set -e; ${script}`])),
    io(() => inMachine(["systemctl", "start", "memex.target"])),
  );
  yield* waitForGateway();
  log(`Snapshot ${name} ${action === "save" ? "saved" : "restored"}.`);
});

const status = Effect.fnUntraced(function* () {
  const state = yield* machineState();
  log(`machine ${BENCH_MACHINE_NAME}: ${state ?? "not created"}`);
  if (state !== "running") return;
  process.stdout.write(
    yield* io(() =>
      inMachine([
        "sh",
        "-c",
        `free -m; df -h ${machineHome} | tail -n 1; for u in $(systemctl list-units --plain --no-legend --all 'memex-*.service' | awk '{print $1}'); do systemctl show "$u" -p Id -p ActiveState -p CPUQuotaPerSecUSec -p MemoryMax -p MemoryCurrent; echo; done; tc qdisc show dev lo`,
      ]),
    ),
  );
});

function printHelp() {
  process.stdout
    .write(`Memex bench machine: the whole self-hosted backend in OrbStack (no Docker), with production's limits

Usage: node server/launcher/bench-machine.mjs <command>

  up [--rebuild] [--net-delay-ms N]
                          Create or start the machine and install the current
                          checkout's self-hosted release with its installer;
                          --rebuild builds the runtime and web app again first.
                          N ms delay per packet on loopback (default ${BENCH_NET_DELAY_MS}; 0: none)
  stop                    Stop the machine (frees its RAM; data stays)
  delete                  Delete the machine, its data and ${path.relative(repoRoot, benchHome)}
  status                  Machine state, disk, RAM, limits per service
  snapshot save [name]    Copy the data (default name: baseline)
  snapshot restore [name] Put a saved copy back, so a test round starts from it
  snapshot list           List saved copies
  run -- <command...>     Run a Mac command with the bench backend's environment
`);
}

const main = Effect.fnUntraced(function* () {
  const [command, ...args] = process.argv.slice(2);
  if (command === "up") return yield* up(args);
  if (command === "stop") {
    if ((yield* machineState()) === "running") {
      yield* io(() => run("orbctl", ["stop", BENCH_MACHINE_NAME]));
    }
    log(`Machine ${BENCH_MACHINE_NAME} stopped.`);
    return;
  }
  if (command === "delete") {
    if ((yield* machineState()) !== null) {
      yield* io(() => run("orbctl", ["delete", "-f", BENCH_MACHINE_NAME]));
    }
    yield* io(() => rm(benchHome, { recursive: true, force: true }));
    log(`Machine ${BENCH_MACHINE_NAME} and ${benchHome} deleted.`);
    return;
  }
  if (command === "status") return yield* status();
  if (command === "snapshot") return yield* snapshot(args);
  if (command === "run") {
    const commandArgs = args[0] === "--" ? args.slice(1) : args;
    if (commandArgs.length === 0)
      return yield* Effect.fail(new Error("Usage: run -- <command...>"));
    const env = yield* benchToolEnvironment();
    yield* io(() =>
      run(commandArgs[0], commandArgs.slice(1), {
        inherit: true,
        env,
      }),
    );
    return;
  }
  printHelp();
  if (command && command !== "help") process.exitCode = 1;
});

Effect.runPromise(main()).catch((error) => {
  process.stderr.write(`[bench] ${error.message}\n`);
  process.exitCode = 1;
});
