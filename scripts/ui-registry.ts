import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { sourceFiles } from "./coss-source.ts";

export const licenseUrl =
  "https://raw.githubusercontent.com/cosscom/ui/main/LICENSE";
export function verifyLicense(content: string | Buffer) {
  if (
    createHash("sha256").update(content).digest("hex") !==
    "c5fd4e7b2b9cc46c144299257369d50ad025fda76e7d731928c7301810c02227"
  ) {
    throw new Error(
      "The coss LICENSE is missing or changed. Restore the upstream MIT LICENSE.",
    );
  }
}
const cssSeed =
  '@import "tailwindcss" source(none);\n@import "tw-animate-css";\n@custom-variant dark (&:is(.dark *));\n';

/**
 * The coss items that the repository installs: the template list and the
 * project list. In the project list, `!name` leaves out an item of the
 * template list.
 */
export async function registryList(root: string) {
  const [template, project] = await Promise.all(
    [false, true].map(async (isProject) => {
      const filename = `scripts/coss-components${isProject ? ".project" : ""}.json`;
      const content = await readFile(path.join(root, filename), "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (isProject && error.code === "ENOENT") {
            return "[]";
          }
          throw error;
        },
      );
      const names: unknown = JSON.parse(content);
      if (
        !Array.isArray(names) ||
        !names.every(
          (name: unknown) =>
            typeof name === "string" &&
            (isProject ? /^!?[a-z0-9-]+$/ : /^[a-z0-9-]+$/).test(name),
        )
      ) {
        throw new Error(`${filename} must be an array of registry names.`);
      }
      return names as string[];
    }),
  );
  const names = new Set([...template!, ...project!]);
  for (const entry of project!.filter((name) => name.startsWith("!"))) {
    const name = entry.slice(1);
    if (!template!.includes(name) || project!.includes(name)) {
      throw new Error(
        `scripts/coss-components.project.json: "${entry}" must leave out an item of scripts/coss-components.json that the project list does not add.`,
      );
    }
    names.delete(entry);
    names.delete(name);
  }
  return [...names];
}

export async function registryText(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`Unknown registry item at ${url}: HTTP 404.`);
    }
    throw new Error(`Cannot read ${url}: HTTP ${response.status}.`);
  }
  return response.text();
}

interface Item {
  dependencies?: string[];
  devDependencies?: string[];
  registryDependencies?: string[];
}

export async function checkCossPackages(root: string, names: string[]) {
  const pkg = JSON.parse(
    await readFile(path.join(root, "client/package.json"), "utf8"),
  );
  const config = JSON.parse(
    await readFile(path.join(root, "client/components.json"), "utf8"),
  );
  const url =
    config.registries?.["@coss"] ?? "https://coss.com/ui/r/{name}.json";
  const seen = new Set<string>();
  const checkItem = async (name: string): Promise<void> => {
    if (seen.has(name)) {
      return;
    }
    seen.add(name);
    if (!/^[a-z0-9-]+$/.test(name)) {
      throw new Error(`Unknown coss item ${name}.`);
    }
    const item: Item = JSON.parse(
      await registryText(url.replace("{name}", name)),
    );
    for (const dependency of [
      ...(item.dependencies ?? []),
      ...(item.devDependencies ?? []),
    ]) {
      const packageName = dependency.replace(/(?<=.)@[^@/]*$/, "");
      if (
        !Object.hasOwn(pkg.dependencies ?? {}, packageName) &&
        !Object.hasOwn(pkg.devDependencies ?? {}, packageName)
      ) {
        throw new Error(
          `@coss/${name} needs approval for npm package ${dependency}. No files or packages were installed.`,
        );
      }
    }
    for (const dependency of item.registryDependencies ?? []) {
      if (!dependency.startsWith("@coss/")) {
        throw new Error(`Check coss dependency ${dependency}.`);
      }
      await checkItem(dependency.slice(6));
    }
  };
  for (const name of names) {
    await checkItem(name);
  }
}

export async function pinnedRegistryCli(root: string) {
  const project = JSON.parse(
    await readFile(path.join(root, "package.json"), "utf8"),
  );
  const pin: string = project.devDependencies?.shadcn ?? "";
  if (!/^\d+\.\d+\.\d+$/.test(pin)) {
    throw new Error("Pin shadcn to an exact dev dependency in package.json.");
  }
  const cli = createRequire(path.join(root, "package.json")).resolve("shadcn");
  const installed = JSON.parse(
    await readFile(path.resolve(path.dirname(cli), "../package.json"), "utf8"),
  );
  if (installed.version !== pin) {
    throw new Error(
      `shadcn ${installed.version} does not match the pin ${pin}. Run pnpm install.`,
    );
  }
  return { cli, pin };
}

export async function generateRegistry(root: string, names: string[]) {
  const { cli, pin } = await pinnedRegistryCli(root);
  const frontend = path.join(root, "client");
  const temporary = await mkdtemp(path.join(os.tmpdir(), `coss-generate-`));
  try {
    const pkg = JSON.parse(
      await readFile(path.join(frontend, "package.json"), "utf8"),
    );
    const config = JSON.parse(
      await readFile(path.join(frontend, "components.json"), "utf8"),
    );
    const directory = `src/features/core/ui/coss`;
    config.aliases = {
      components: `@/features/core/ui/coss`,
      ui: `@/features/core/ui/coss`,
      utils: "@/features/core/ui/coss/lib/utils",
      lib: `@/features/core/ui/coss/lib`,
      hooks: `@/features/core/ui/coss`,
    };
    config.tailwind.css = `src/features/core/ui/coss.css`;
    config.registries = {
      "@coss": "https://coss.com/ui/r/{name}.json",
      ...config.registries,
    };
    const registryUrl = (name: string) =>
      config.registries["@coss"].replace("{name}", name);
    await checkCossPackages(root, names);
    const style = JSON.parse(await registryText(registryUrl("style")));
    style.registryDependencies = names.map((name) => `@coss/${name}`);
    const item = path.join(temporary, "coss-style.json");
    await writeFile(item, JSON.stringify(style));
    const requested = [item];

    await writeFile(path.join(temporary, "package.json"), JSON.stringify(pkg));
    await writeFile(
      path.join(temporary, "components.json"),
      JSON.stringify(config),
    );
    await writeFile(
      path.join(temporary, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
    );
    await symlink(
      path.join(frontend, "node_modules"),
      path.join(temporary, "node_modules"),
      "dir",
    );
    const css = path.join(temporary, config.tailwind.css);
    await mkdir(path.dirname(css), { recursive: true });
    let seed = cssSeed;

    const colors = Object.keys(style.cssVars.light).filter(
      (name) => name !== "radius",
    );
    seed += `@theme inline {\n${colors.map((name) => `  --color-${name}: var(--${name});`).join("\n")}\n  --radius-sm: calc(var(--radius) - 4px);\n  --radius-md: calc(var(--radius) - 2px);\n  --radius-lg: var(--radius);\n  --radius-xl: calc(var(--radius) + 4px);\n}\n`;

    await writeFile(css, seed);
    const result = spawnSync(
      process.execPath,
      [
        cli,
        "add",
        ...requested,
        "--cwd",
        temporary,
        "--path",
        directory,
        "--yes",
        "--overwrite",
        "--dry-run",
        "--view",
        "src/features/core/ui/",
      ],
      {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: 180_000,
        env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
      },
    );
    if (result.status !== 0) {
      throw new Error(
        `The pinned CLI failed.\n${result.stderr || result.stdout || result.error?.message}`,
      );
    }
    const generated = sourceFiles(result.stdout);
    const theme = generated.get(config.tailwind.css);
    if (!theme) {
      throw new Error("The CLI returned no coss theme.");
    }
    const variables: string[] = [];
    const transformed = theme
      .toString()
      .replace(/\.theme\s*\{([^{}]*)\}/g, (block, declarations: string) => {
        const remaining = declarations.replace(
          /\s*(--(?:animate|font)-[\w-]+\s*:[^;]+;)/g,
          (_declaration, variable: string) => {
            variables.push(`  ${variable}`);
            return "";
          },
        );
        return remaining.trim() ? block.replace(declarations, remaining) : "";
      })
      .replace(/^[\t ]+$/gm, "");
    if (variables.length) {
      generated.set(
        config.tailwind.css,
        Buffer.from(`${transformed}\n@theme {\n${variables.join("\n")}\n}\n`),
      );
    }
    for (const filename of generated.keys()) {
      if (
        !filename.startsWith(`${directory}/`) &&
        filename !== config.tailwind.css
      ) {
        throw new Error(`Unexpected CLI source: ${filename}`);
      }
    }
    return { generated, pin };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
