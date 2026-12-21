/* oxlint-disable no-console */
/* global console, process, structuredClone */

import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(__filename), "../..");
const coreRoot = path.join(
  repoRoot,
  "client",
  "touchpoints",
  "agent-plugins",
  "source",
);
const configPath = path.join(coreRoot, "adapters.json");
const checkOnly = process.argv.includes("--check");

function assertRelativePath(relativePath, context) {
  if (
    typeof relativePath !== "string" ||
    relativePath.length === 0 ||
    path.isAbsolute(relativePath) ||
    relativePath.split(/[\\/]/).includes("..")
  ) {
    throw new Error(`${context} must be a safe relative path`);
  }
}

function mergeObjects(base, override) {
  if (override == null) return structuredClone(base);

  const result = structuredClone(base);
  for (const [key, value] of Object.entries(override)) {
    if (
      value != null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      result[key] != null &&
      typeof result[key] === "object" &&
      !Array.isArray(result[key])
    ) {
      result[key] = mergeObjects(result[key], value);
    } else {
      result[key] = structuredClone(value);
    }
  }
  return result;
}

async function readCoreFile(relativePath) {
  assertRelativePath(relativePath, "Core source path");
  return readFile(path.join(coreRoot, relativePath), "utf8");
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function validateConfig(config) {
  if (config.schemaVersion !== 1 || !Array.isArray(config.adapters)) {
    throw new Error("Unsupported Memex agent adapter configuration");
  }

  const adapterIds = new Set();
  const outputDirectories = new Set();
  for (const adapter of config.adapters) {
    if (!adapter.id || adapterIds.has(adapter.id)) {
      throw new Error(`Adapter id must be unique: ${adapter.id ?? ""}`);
    }
    adapterIds.add(adapter.id);

    assertRelativePath(
      adapter.outputDirectory,
      `Output directory for ${adapter.id}`,
    );
    if (outputDirectories.has(adapter.outputDirectory)) {
      throw new Error(
        `Adapter output directory must be unique: ${adapter.outputDirectory}`,
      );
    }
    outputDirectories.add(adapter.outputDirectory);

    if (adapter.manifestPath != null) {
      assertRelativePath(
        adapter.manifestPath,
        `Manifest path for ${adapter.id}`,
      );
    }

    if (adapter.manifestMirrors != null) {
      if (adapter.manifestPath == null) {
        throw new Error(
          `Adapter ${adapter.id} declares manifestMirrors without manifestPath`,
        );
      }
      if (!Array.isArray(adapter.manifestMirrors)) {
        throw new Error(`manifestMirrors for ${adapter.id} must be an array`);
      }
      for (const mirrorPath of adapter.manifestMirrors) {
        assertRelativePath(
          mirrorPath,
          `Manifest mirror path for ${adapter.id}`,
        );
      }
    }
  }
}

async function buildExpectedOutputs(config) {
  const expected = new Map();
  const coreMcpServer = JSON.parse(await readCoreFile(config.core.mcpServer));

  if (config.core.portableMcpOutput) {
    assertRelativePath(config.core.portableMcpOutput, "Portable MCP output");
    expected.set(
      path.join(coreRoot, config.core.portableMcpOutput),
      `${JSON.stringify({ mcpServers: { memex: coreMcpServer } }, null, 2)}\n`,
    );
  }

  for (const adapter of config.adapters) {
    const outputRoot = path.join(repoRoot, adapter.outputDirectory);

    for (const skill of adapter.skills ?? []) {
      assertRelativePath(skill.source, `Skill source for ${adapter.id}`);
      assertRelativePath(skill.target, `Skill target for ${adapter.id}`);

      const source = (await readCoreFile(skill.source)).trimEnd();
      const appendix = skill.append
        ? (await readCoreFile(skill.append)).trim()
        : null;
      const content = appendix ? `${source}\n\n${appendix}\n` : `${source}\n`;
      expected.set(path.join(outputRoot, skill.target), content);
    }

    for (const file of adapter.files ?? []) {
      assertRelativePath(file.source, `File source for ${adapter.id}`);
      assertRelativePath(file.target, `File target for ${adapter.id}`);
      expected.set(
        path.join(outputRoot, file.target),
        await readCoreFile(file.source),
      );
    }

    if (adapter.mcp) {
      assertRelativePath(adapter.mcp.target, `MCP target for ${adapter.id}`);
      const memexServer = mergeObjects(
        coreMcpServer,
        adapter.mcp.coreOverrides,
      );
      const mcpConfig = {
        mcpServers: {
          memex: memexServer,
          ...(adapter.mcp.additionalServers ?? {}),
        },
      };
      expected.set(
        path.join(outputRoot, adapter.mcp.target),
        `${JSON.stringify(mcpConfig, null, 2)}\n`,
      );
    }

    if (adapter.manifestPath != null && adapter.manifestMirrors?.length) {
      const canonicalManifest = await readFile(
        path.join(outputRoot, adapter.manifestPath),
        "utf8",
      );
      for (const mirrorPath of adapter.manifestMirrors) {
        expected.set(path.join(outputRoot, mirrorPath), canonicalManifest);
      }
    }
  }

  const canonicalSkillPath = "skills/memex-agent-skill/SKILL.md";
  const canonicalSkill = (await readCoreFile(canonicalSkillPath)).trimEnd();
  for (const output of config.core.auxiliarySkillOutputs ?? []) {
    assertRelativePath(output, "Auxiliary skill output");
    expected.set(path.join(repoRoot, output), `${canonicalSkill}\n`);
  }

  if (config.core.docsSnippetOutput) {
    assertRelativePath(config.core.docsSnippetOutput, "Docs snippet output");
    const fenceLength = Math.max(
      3,
      ...Array.from(
        canonicalSkill.matchAll(/^`+/gm),
        ([fence]) => fence.length + 1,
      ),
    );
    const fence = "`".repeat(fenceLength);
    expected.set(
      path.join(repoRoot, config.core.docsSnippetOutput),
      `${fence}md\n${canonicalSkill}\n${fence}\n`,
    );
  }

  return expected;
}

async function synchronize(expected) {
  const changed = [];
  const drifted = [];

  for (const [filePath, expectedContent] of expected) {
    const currentContent = (await fileExists(filePath))
      ? await readFile(filePath, "utf8")
      : null;
    if (currentContent === expectedContent) continue;

    const relativePath = path.relative(repoRoot, filePath);
    if (checkOnly) {
      drifted.push(relativePath);
      continue;
    }

    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, expectedContent);
    changed.push(relativePath);
  }

  if (drifted.length > 0) {
    throw new Error(
      `Generated agent plugin files are out of date:\n${drifted
        .map((filePath) => `- ${filePath}`)
        .join("\n")}\nRun pnpm run sync:agent-plugins.`,
    );
  }

  return changed;
}

async function validateAdapterManifests(config) {
  const missing = [];
  for (const adapter of config.adapters) {
    if (adapter.manifestPath == null) continue;
    const paths = [adapter.manifestPath, ...(adapter.manifestMirrors ?? [])];
    for (const relManifestPath of paths) {
      const manifestPath = path.join(
        repoRoot,
        adapter.outputDirectory,
        relManifestPath,
      );
      if (!(await fileExists(manifestPath))) {
        missing.push(path.relative(repoRoot, manifestPath));
      }
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Agent adapters are missing platform manifests:\n${missing
        .map((filePath) => `- ${filePath}`)
        .join("\n")}`,
    );
  }
}

async function main() {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  validateConfig(config);
  const expected = await buildExpectedOutputs(config);
  const changed = await synchronize(expected);
  await validateAdapterManifests(config);

  if (checkOnly) {
    console.log(
      `Agent plugin adapters are current (${config.adapters.length} adapters).`,
    );
    return;
  }

  console.log(
    `Synchronized ${config.adapters.length} agent plugin adapters (${changed.length} files updated).`,
  );
}

await main();
