import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { railpackServiceSpecs } from "../client/touchpoints/self-hosting/railway/railpack-specs.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const launcherPackage = JSON.parse(
  readFileSync(path.join(repoRoot, "server/launcher/package.json"), "utf8"),
);
const pinnedPnpmVersion = String(launcherPackage.packageManager).split("@")[1];
const pinnedEffectVersion = String(launcherPackage.dependencies.effect);
const INSTALL_LAUNCHER_CMD =
  "pnpm --dir server/launcher install --frozen-lockfile --prod --ignore-workspace";

function usesLauncher(commands: readonly (string | undefined)[]): boolean {
  return commands.some(
    (command) =>
      typeof command === "string" && command.includes("server/launcher/"),
  );
}

function usesMonorepoBuild(buildCommand: string | undefined): boolean {
  if (!buildCommand) return false;
  return (
    buildCommand.includes("pnpm run ") ||
    buildCommand.includes("scripts/build-tools/build-self-hosted-runtime.mjs")
  );
}

function assertInstallsLauncherBeforeUse(
  label: string,
  buildCommand: string | undefined,
  railpackPath: string,
) {
  const railpack = JSON.parse(
    readFileSync(path.join(repoRoot, railpackPath), "utf8"),
  );
  assert.equal(
    railpack.packages?.pnpm,
    pinnedPnpmVersion,
    `${label} (${railpackPath}) must pin packages.pnpm to ${pinnedPnpmVersion} so isolated builds can install server/launcher`,
  );
  assert.equal(
    typeof buildCommand,
    "string",
    `${label} must define buildCommand to install server/launcher`,
  );
  const installIndex = buildCommand.indexOf(INSTALL_LAUNCHER_CMD);
  assert.notEqual(
    installIndex,
    -1,
    `${label} buildCommand must run "${INSTALL_LAUNCHER_CMD}"`,
  );
  const cliIndex = buildCommand.indexOf("server/launcher/cli.mjs");
  if (cliIndex !== -1) {
    assert.ok(
      installIndex < cliIndex,
      `${label} must install server/launcher before invoking server/launcher/cli.mjs`,
    );
  }
}

test("every isolated Railway service config installs server/launcher dependencies", () => {
  const servicesRoot = path.join(repoRoot, "server/services/railway");
  const serviceDirs = readdirSync(servicesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const checked: string[] = [];
  for (const name of serviceDirs) {
    const railwayPath = path.join(servicesRoot, name, "railway.json");
    const railpackRel = `server/services/railway/${name}/railpack.json`;
    if (
      !existsSync(railwayPath) ||
      !existsSync(path.join(repoRoot, railpackRel))
    ) {
      continue;
    }
    const railway = JSON.parse(readFileSync(railwayPath, "utf8"));
    if (railway.build?.builder !== "RAILPACK") continue;
    const railpack = JSON.parse(
      readFileSync(path.join(repoRoot, railpackRel), "utf8"),
    );
    const buildCommand: string | undefined = railway.build?.buildCommand;
    const preDeploy = Array.isArray(railway.deploy?.preDeployCommand)
      ? railway.deploy.preDeployCommand.join(" ")
      : undefined;
    const commands = [
      buildCommand,
      preDeploy,
      railway.deploy?.startCommand,
      railpack.deploy?.startCommand,
    ];
    if (!usesLauncher(commands) || usesMonorepoBuild(buildCommand)) continue;
    checked.push(name);
    assertInstallsLauncherBeforeUse(
      `server/services/railway/${name}/railway.json`,
      buildCommand,
      railpackRel,
    );
  }

  for (const required of [
    "auth",
    "core",
    "migrate",
    "object-storage",
    "postgres",
    "qdrant",
    "realtime",
    "rest",
    "rest-gateway",
    "self-hosted-proxy",
    "setup",
    "storage-gateway",
  ]) {
    assert.ok(
      checked.includes(required),
      `expected isolated Railway service "${required}" to be checked`,
    );
  }
});

test("every isolated self-hosted Railpack spec installs server/launcher dependencies", () => {
  const checked: string[] = [];
  for (const [name, spec] of Object.entries(railpackServiceSpecs)) {
    const preDeploy = Array.isArray(spec.preDeployCommand)
      ? spec.preDeployCommand.join(" ")
      : undefined;
    const commands = [spec.buildCommand, preDeploy, spec.startCommand];
    if (!usesLauncher(commands) || usesMonorepoBuild(spec.buildCommand)) {
      continue;
    }
    checked.push(name);
    assertInstallsLauncherBeforeUse(
      `railpackServiceSpecs["${name}"]`,
      spec.buildCommand,
      spec.railpackConfigPath,
    );
  }

  for (const required of [
    "setup",
    "db",
    "rest",
    "memex-gateway",
    "realtime",
    "qdrant",
    "object-storage",
    "memex-caddy",
    "migrate",
    "memex-auth",
    "memex-storage-gateway",
  ]) {
    assert.ok(
      checked.includes(required),
      `expected isolated Railpack spec "${required}" to be checked`,
    );
  }
});

test("isolated staged Railway service fails without launcher install and runs after its build install step", (t) => {
  const stageDir = mkdtempSync(path.join(tmpdir(), "memex-railway-launcher-"));
  t.after(() => rmSync(stageDir, { recursive: true, force: true }));

  cpSync(
    path.join(repoRoot, "server/launcher"),
    path.join(stageDir, "server/launcher"),
    {
      recursive: true,
      filter: (source) => {
        const rel = path.relative(repoRoot, source).split(path.sep).join("/");
        return (
          !rel.includes("/node_modules/") &&
          !rel.endsWith(".test.mjs") &&
          !rel.endsWith(".test.js")
        );
      },
    },
  );
  mkdirSync(path.join(stageDir, "server/services/railway/auth"), {
    recursive: true,
  });
  cpSync(
    path.join(repoRoot, "server/services/railway/auth/credential.mjs"),
    path.join(stageDir, "server/services/railway/auth/credential.mjs"),
  );
  mkdirSync(path.join(stageDir, "server/database"), { recursive: true });
  cpSync(
    path.join(repoRoot, "server/database/local.config.json"),
    path.join(stageDir, "server/database/local.config.json"),
  );
  writeFileSync(
    path.join(stageDir, "package.json"),
    `${JSON.stringify(
      {
        name: "memex-railway-rest",
        private: true,
        type: "module",
        // Without it, Corepack runs the newest pnpm that this machine used,
        // and the launcher package refuses another version than its own.
        packageManager: launcherPackage.packageManager,
        engines: { node: ">=24 <25" },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    path.join(stageDir, "pnpm-workspace.yaml"),
    "nodeLinker: hoisted\n",
  );

  // Without workspace node_modules or a launcher install, both direct CLI and exec.sh fail on Effect.
  const missingCli = spawnSync(
    process.execPath,
    ["server/launcher/cli.mjs", "manifest"],
    { cwd: stageDir, encoding: "utf8", env: { HOME: stageDir } },
  );
  assert.notEqual(missingCli.status, 0);
  assert.match(missingCli.stderr, /ERR_MODULE_NOT_FOUND[\s\S]*'effect'/);

  const missingExec = spawnSync(
    "/bin/sh",
    [
      "server/launcher/exec.sh",
      "rest",
      "--mode",
      "railway",
      "--service-env-only",
    ],
    {
      cwd: stageDir,
      encoding: "utf8",
      env: {
        HOME: stageDir,
        PATH: process.env.PATH ?? "",
        MEMEX_NODE_BIN: process.execPath,
      },
    },
  );
  assert.notEqual(missingExec.status, 0);
  assert.match(missingExec.stderr, /ERR_MODULE_NOT_FOUND[\s\S]*'effect'/);

  const restRailway = JSON.parse(
    readFileSync(
      path.join(repoRoot, "server/services/railway/rest/railway.json"),
      "utf8",
    ),
  );
  const firstStep = String(restRailway.build?.buildCommand ?? "")
    .split("&&")[0]
    ?.trim();
  assert.equal(
    firstStep,
    INSTALL_LAUNCHER_CMD,
    "rest railway.json must install server/launcher as its first build step",
  );

  const installResult = spawnSync("/bin/sh", ["-c", firstStep], {
    cwd: stageDir,
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: process.env.HOME ?? stageDir,
    },
  });
  assert.equal(
    installResult.status,
    0,
    `launcher install failed:\n${installResult.stdout}\n${installResult.stderr}`,
  );

  const installedEffect = JSON.parse(
    readFileSync(
      path.join(stageDir, "server/launcher/node_modules/effect/package.json"),
      "utf8",
    ),
  );
  assert.equal(installedEffect.version, pinnedEffectVersion);
  assert.equal(existsSync(path.join(stageDir, "node_modules")), false);

  const manifestResult = spawnSync(
    process.execPath,
    ["server/launcher/cli.mjs", "manifest"],
    { cwd: stageDir, encoding: "utf8", env: { HOME: stageDir } },
  );
  assert.equal(manifestResult.status, 0, manifestResult.stderr);
  const { platform: _platform, ...manifest } = JSON.parse(
    manifestResult.stdout,
  );
  assert.deepEqual(
    manifest,
    JSON.parse(
      readFileSync(
        path.join(repoRoot, "server/launcher/manifest.json"),
        "utf8",
      ),
    ),
  );

  const envResult = spawnSync(
    process.execPath,
    [
      "server/launcher/cli.mjs",
      "env",
      "--mode",
      "railway",
      "--cache-dir",
      path.join(stageDir, ".memex-programs"),
    ],
    {
      cwd: stageDir,
      encoding: "utf8",
      env: { HOME: stageDir, MEMEX_LAUNCHER_MODE: "railway" },
    },
  );
  assert.equal(envResult.status, 0, envResult.stderr);
  assert.equal(JSON.parse(envResult.stdout).mode, "railway");

  // Confirm exec.sh runs the launcher past module resolution for isolated services.
  for (const serviceName of [
    "rest",
    "gateway",
    "realtime",
    "functions-always-on",
  ]) {
    const execResult = spawnSync(
      "/bin/sh",
      [
        "server/launcher/exec.sh",
        serviceName,
        "--mode",
        "railway",
        "--service-env-only",
        "--cache-dir",
        path.join(stageDir, ".memex-programs"),
      ],
      {
        cwd: stageDir,
        encoding: "utf8",
        env: {
          HOME: stageDir,
          PATH: process.env.PATH ?? "",
          MEMEX_NODE_BIN: process.execPath,
          MEMEX_LAUNCHER_MODE: "railway",
        },
      },
    );
    assert.doesNotMatch(
      execResult.stderr,
      /ERR_MODULE_NOT_FOUND[\s\S]*'effect'/,
      `${serviceName} exec.sh must resolve Effect after launcher install`,
    );
  }
});
