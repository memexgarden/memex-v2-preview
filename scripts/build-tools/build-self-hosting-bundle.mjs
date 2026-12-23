import { build } from "esbuild";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const outputRoot = path.resolve(
  process.env.MEMEX_SELF_HOSTED_BUNDLE_OUT ??
    path.join(repoRoot, "build/self-hosting/bundle"),
);
const releaseConfig = JSON.parse(
  await readFile(path.join(repoRoot, "config/release-version.json"), "utf8"),
);

function readEnvValue(name) {
  const value = process.env[name]?.trim() ?? "";
  if (!value) {
    throw new Error(`${name} is required to build a release bundle`);
  }
  if (!/^[A-Za-z0-9._/:@?&=,+-]+$/.test(value)) {
    throw new Error(
      `${name} contains characters that are unsafe in release.env`,
    );
  }
  return value;
}

const obfuscateSelfHosted = process.env.MEMEX_SELF_HOSTED_OBFUSCATE === "true";

const metadata = {
  version: releaseConfig.version,
  runtime: "native",
  obfuscated: obfuscateSelfHosted,
  minExtensionVersion: readEnvValue("MEMEX_MIN_EXTENSION_VERSION"),
  maxExtensionVersion: readEnvValue("MEMEX_MAX_EXTENSION_VERSION"),
  recommendedExtensionVersion: readEnvValue(
    "MEMEX_RECOMMENDED_EXTENSION_VERSION",
  ),
  schemaVersion: readEnvValue("MEMEX_SCHEMA_VERSION"),
  releaseManifestUrl: readEnvValue("MEMEX_RELEASE_MANIFEST_URL"),
  releaseKeyId: readEnvValue("MEMEX_RELEASE_KEY_ID"),
};
const releasePublicKeyPath = path.resolve(
  readEnvValue("MEMEX_RELEASE_PUBLIC_KEY_FILE"),
);

async function copyFilteredFiles(sourceDir, targetDir, predicate) {
  await mkdir(targetDir, { recursive: true });
  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!predicate(entry.name)) continue;
    await copyFile(
      path.join(sourceDir, entry.name),
      path.join(targetDir, entry.name),
    );
  }
}

await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputRoot, { recursive: true });

// Each entry must keep its own import.meta.url and import.meta.main. Only
// package dependencies can move into shared chunks.
const launcherDir = path.join(repoRoot, "server/launcher");
const launcherOutput = path.join(outputRoot, "server/launcher");
const entryPoints = (await readdir(launcherDir))
  .filter((name) => name.endsWith(".mjs") && !name.endsWith(".test.mjs"))
  .map((name) => path.join(launcherDir, name));
await build({
  entryPoints,
  outdir: launcherOutput,
  outExtension: { ".js": ".mjs" },
  platform: "node",
  format: "esm",
  target: "node24",
  bundle: true,
  splitting: true,
  plugins: [
    {
      name: "keep-launcher-paths",
      setup(context) {
        context.onResolve({ filter: /^\.\.?\// }, ({ resolveDir, path }) => {
          if (resolveDir === launcherDir) return { path, external: true };
        });
      },
    },
  ],
});
await copyFilteredFiles(
  launcherDir,
  launcherOutput,
  (name) =>
    name.endsWith(".sh") ||
    name === "manifest.json" ||
    name === "performance-profiles.json",
);
const launcherManifestRaw = await readFile(
  path.join(outputRoot, "server/launcher/manifest.json"),
  "utf8",
);
const launcherManifest = JSON.parse(launcherManifestRaw);
const launcherManifestSha256 = createHash("sha256")
  .update(launcherManifestRaw)
  .digest("hex");

// 2. Ship launcher-referenced service configs, start scripts, migrations,
// pinned pnpm lockfiles (installed on the target with --frozen-lockfile --prod),
// and Node service entrypoints.
const staticCopies = [
  [
    "server/services/railway/rest-gateway/Caddyfile",
    "server/services/railway/rest-gateway/Caddyfile",
  ],
  [
    "server/services/railway/rest-gateway/start.sh",
    "server/services/railway/rest-gateway/start.sh",
  ],
  [
    "server/services/railway/realtime/Caddyfile",
    "server/services/railway/realtime/Caddyfile",
  ],
  [
    "server/services/railway/realtime/start.sh",
    "server/services/railway/realtime/start.sh",
  ],
  [
    "server/services/railway/realtime/prepare-database.exs",
    "server/services/railway/realtime/prepare-database.exs",
  ],
  [
    "server/services/railway/qdrant/start.sh",
    "server/services/railway/qdrant/start.sh",
  ],
  [
    "server/services/railway/functions/server.mjs",
    "server/services/railway/functions/server.mjs",
  ],
  [
    "server/services/railway/functions/project-jwt.mjs",
    "server/services/railway/functions/project-jwt.mjs",
  ],
  [
    "server/services/railway/functions/always-on.json",
    "server/services/railway/functions/always-on.json",
  ],
  [
    "server/scripts/database/migrate.mjs",
    "server/scripts/database/migrate.mjs",
  ],
  ["server/database/local.config.json", "server/database/local.config.json"],
  [
    "client/touchpoints/self-hosting/proxy/Caddyfile",
    "client/touchpoints/self-hosting/proxy/Caddyfile",
  ],
  ["client/touchpoints/self-hosting/proxy/Caddyfile", "proxy/Caddyfile"],
  [
    "client/touchpoints/self-hosting/runtime-dependencies/package.json",
    "client/touchpoints/self-hosting/runtime-dependencies/package.json",
  ],
  [
    "client/touchpoints/self-hosting/runtime-dependencies/pnpm-lock.yaml",
    "client/touchpoints/self-hosting/runtime-dependencies/pnpm-lock.yaml",
  ],
  [
    "client/touchpoints/self-hosting/runtime-dependencies/pnpm-workspace.yaml",
    "client/touchpoints/self-hosting/runtime-dependencies/pnpm-workspace.yaml",
  ],
  ["client/touchpoints/self-hosting/bin/memex", "bin/memex"],
  ["client/touchpoints/self-hosting/install.sh", "install.sh"],
];
for (const [srcRel, dstRel] of staticCopies) {
  const src = path.join(repoRoot, srcRel);
  const dst = path.join(outputRoot, dstRel);
  await mkdir(path.dirname(dst), { recursive: true });
  await copyFile(src, dst);
}

await copyFilteredFiles(
  path.join(repoRoot, "server/services/railway/auth"),
  path.join(outputRoot, "server/services/railway/auth"),
  (name) =>
    name === "package.json" ||
    name === "pnpm-lock.yaml" ||
    name === "pnpm-workspace.yaml" ||
    name.endsWith(".sql") ||
    (name.endsWith(".mjs") && !name.endsWith(".test.mjs")),
);
await copyFilteredFiles(
  path.join(repoRoot, "server/services/railway/storage-gateway"),
  path.join(outputRoot, "server/services/railway/storage-gateway"),
  (name) =>
    name === "package.json" ||
    name === "pnpm-lock.yaml" ||
    name === "pnpm-workspace.yaml" ||
    (name.endsWith(".mjs") && !name.endsWith(".test.mjs")),
);
await copyFilteredFiles(
  path.join(repoRoot, "client/touchpoints/self-hosting/setup"),
  path.join(outputRoot, "client/touchpoints/self-hosting/setup"),
  (name) => name === "configure.mjs",
);
await copyFilteredFiles(
  path.join(repoRoot, "client/touchpoints/self-hosting/ops"),
  path.join(outputRoot, "client/touchpoints/self-hosting/ops"),
  (name) => name.endsWith(".mjs") && !name.endsWith(".test.mjs"),
);
await cp(
  path.join(repoRoot, "server/database/migrations"),
  path.join(outputRoot, "server/database/migrations"),
  { recursive: true },
);

// 3. Ship pre-built self-hosted Node runtime + web assets when present.
const builtRuntimeDir = path.join(repoRoot, "dist/server/self-hosted");
const hasBuiltRuntime = existsSync(path.join(builtRuntimeDir, "build.json"));
if (hasBuiltRuntime) {
  await cp(builtRuntimeDir, path.join(outputRoot, "dist/server/self-hosted"), {
    recursive: true,
  });
}

// 4. Railway self-hosting template and signing public keys.
await cp(
  path.join(repoRoot, "client/touchpoints/self-hosting/railway"),
  path.join(outputRoot, "railway"),
  { recursive: true },
);
await rm(path.join(outputRoot, "railway/deployment-plan.json"), {
  force: true,
});
await rm(path.join(outputRoot, "railway/railway.test.mjs"), {
  force: true,
});
await rm(path.join(outputRoot, "railway/node_modules"), {
  recursive: true,
  force: true,
});
await mkdir(path.join(outputRoot, "secrets"), { recursive: true });
await cp(
  releasePublicKeyPath,
  path.join(outputRoot, "secrets/memex-release-public-key.pem"),
);
await mkdir(path.join(outputRoot, "memex-state"), { recursive: true });
await chmod(path.join(outputRoot, "install.sh"), 0o755);
await chmod(path.join(outputRoot, "bin/memex"), 0o755);
await chmod(path.join(outputRoot, "railway/deploy.sh"), 0o755);
await chmod(
  path.join(outputRoot, "server/services/railway/rest-gateway/start.sh"),
  0o755,
);
await chmod(
  path.join(outputRoot, "server/services/railway/realtime/start.sh"),
  0o755,
);
await chmod(
  path.join(outputRoot, "server/services/railway/qdrant/start.sh"),
  0o755,
);

const releaseEnvironment = {
  MEMEX_SELF_HOSTED_RUNTIME: "native",
  MEMEX_LAUNCHER_MANIFEST_SHA256: launcherManifestSha256,
  MEMEX_SELF_HOSTED_OBFUSCATE: metadata.obfuscated ? "true" : "false",
  MEMEX_SERVER_VERSION: metadata.version,
  MEMEX_MIN_EXTENSION_VERSION: metadata.minExtensionVersion,
  MEMEX_MAX_EXTENSION_VERSION: metadata.maxExtensionVersion,
  MEMEX_RECOMMENDED_EXTENSION_VERSION: metadata.recommendedExtensionVersion,
  MEMEX_SCHEMA_VERSION: metadata.schemaVersion,
  MEMEX_RELEASE_MANIFEST_URL: metadata.releaseManifestUrl,
  MEMEX_RELEASE_KEY_ID: metadata.releaseKeyId,
};
await writeFile(
  path.join(outputRoot, "release.env"),
  `${Object.entries(releaseEnvironment)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n")}\n`,
);

await writeFile(
  path.join(outputRoot, "release.json"),
  `${JSON.stringify(
    {
      version: metadata.version,
      runtime: "native",
      obfuscated: metadata.obfuscated,
      minExtensionVersion: metadata.minExtensionVersion,
      maxExtensionVersion: metadata.maxExtensionVersion,
      recommendedExtensionVersion: metadata.recommendedExtensionVersion,
      schemaVersion: Number(metadata.schemaVersion),
      releaseManifestUrl: metadata.releaseManifestUrl,
      releaseKeyId: metadata.releaseKeyId,
      launcher: {
        cli: "server/launcher/cli.mjs",
        manifest: "server/launcher/manifest.json",
        manifestVersion: launcherManifest.version ?? 1,
        manifestSha256: launcherManifestSha256,
        programs: Object.keys(launcherManifest.programs ?? {}),
        builtRuntimeIncluded: hasBuiltRuntime,
      },
    },
    null,
    2,
  )}\n`,
);

const files = [];
async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(absolute);
    else if (entry.isFile()) files.push(absolute);
  }
}
await walk(outputRoot);
const checksums = [];
for (const filePath of files.sort()) {
  const bytes = await readFile(filePath);
  checksums.push(
    `${createHash("sha256").update(bytes).digest("hex")}  ${path.relative(outputRoot, filePath)}`,
  );
}
await writeFile(
  path.join(outputRoot, "SHA256SUMS"),
  `${checksums.join("\n")}\n`,
);
const bundleStat = await stat(outputRoot);
process.stdout.write(
  `Self-hosting bundle ${metadata.version} (native) built at ${outputRoot} (${bundleStat.isDirectory() ? "directory" : "unknown"})\n`,
);
