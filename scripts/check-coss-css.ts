import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { root: { type: "string" } } });
const root = path.resolve(
  values.root ?? fileURLToPath(new URL("..", import.meta.url)),
);
const output = await mkdtemp(path.join(os.tmpdir(), "coss-css-"));

async function files(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) => {
        const filename = path.join(directory, entry.name);
        return entry.isDirectory() ? files(filename) : [filename];
      }),
    )
  ).flat();
}

try {
  const hook = await readFile(
    path.join(root, "client/src/features/core/ui/coss/use-media-query.ts"),
    "utf8",
  );
  const map = hook.match(/const BREAKPOINTS = \{([^}]+)\} as const/);
  if (!map) {
    throw new Error("Cannot read the coss hook breakpoint map.");
  }
  const breakpoints = [...map[1]!.matchAll(/"?([\w]+)"?:\s*(\d+)/g)].map(
    (match) => ({ name: match[1]!, pixels: Number(match[2]) }),
  );
  if (!breakpoints.length) {
    throw new Error("The coss hook breakpoint map is empty.");
  }
  const sources = (
    await files(path.join(root, "client/src/features/core/ui/coss"))
  ).filter((sourcePath) => /\.[jt]sx?$/.test(sourcePath));
  const probe = path.join(output, "breakpoints.txt");
  await writeFile(
    probe,
    breakpoints
      .map(({ name }) => `${name}:[--coss-breakpoint-check:${name}]`)
      .join("\n"),
  );
  // A build ships the utilities of the parts that its chunks bundle, so a
  // build of the app does not have the classes of every coss part. The
  // compiler of the build makes one sheet of all parts and the probe.
  const compile = spawnSync(
    "pnpm",
    [
      "--filter",
      "client",
      "exec",
      "node",
      "build/utility-css.ts",
      "--outDir",
      output,
      ...sources,
      probe,
    ],
    {
      cwd: root,
      stdio: "inherit",
    },
  );
  if (compile.status !== 0) {
    throw new Error("Cannot compile the coss CSS.");
  }
  const styles = (
    await Promise.all(
      (await files(output))
        .filter((filename) => filename.endsWith(".css"))
        .map((filename) => readFile(filename, "utf8")),
    )
  ).join("\n");
  const utilities = new Set<string>();
  for (const filename of sources) {
    const source = await readFile(filename, "utf8");
    for (const match of source.matchAll(
      /(?<![\w-])(?:animate|font)-[a-z][\w-]*/g,
    )) {
      utilities.add(match[0]);
    }
  }
  const missing = [...utilities].filter(
    (utility) =>
      !new RegExp(`(?:\\.|\\\\:)${utility}(?=[{:,\\s.>+~\\[])`).test(styles),
  );
  if (missing.length) {
    throw new Error(
      `Compiled CSS has no coss utilities: ${missing.toSorted().join(", ")}`,
    );
  }
  const checked = new Set<string>();
  const blocks: string[] = [];
  for (const token of styles.matchAll(/([^{}]*)([{}])/g)) {
    if (token[2] === "{") {
      blocks.push(token[1]!);
      continue;
    }
    const declaration = token[1]!.match(/--coss-breakpoint-check:([\w]+)/);
    if (declaration) {
      const breakpoint = breakpoints.find(
        ({ name }) => name === declaration[1],
      );
      const media = blocks
        .join(" ")
        .match(
          /@media\s*\(\s*(?:width\s*>=|min-width\s*:)\s*([\d.]+)(rem|px)\s*\)/,
        );
      const pixels = media
        ? Number(media[1]) * (media[2] === "rem" ? 16 : 1)
        : undefined;
      if (!breakpoint || pixels !== breakpoint.pixels) {
        throw new Error(
          `Compiled Tailwind breakpoint ${declaration[1]} is ${pixels === undefined ? "missing" : `${pixels}px`}; coss requires ${breakpoint ? `${breakpoint.pixels}px` : "no such breakpoint"}.`,
        );
      }
      checked.add(breakpoint.name);
    }
    blocks.pop();
  }
  const missingBreakpoints = breakpoints.filter(
    ({ name }) => !checked.has(name),
  );
  if (missingBreakpoints.length) {
    throw new Error(
      `Compiled CSS has no coss breakpoint probes: ${missingBreakpoints.map(({ name }) => name).join(", ")}`,
    );
  }
  console.log(
    `Checked ${utilities.size} coss animation and font utilities in compiled CSS.`,
  );
  console.log(
    `Checked ${checked.size} coss breakpoints in compiled Tailwind CSS.`,
  );
} finally {
  await rm(output, { recursive: true, force: true });
}
