import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { sourceFiles } from "./coss-source.ts";
import { pinnedRegistryCli, registryText } from "./ui-registry.ts";

export const vendorRegistries = {
  "@shadcn": {
    url: "https://ui.shadcn.com/r/styles/base-mira/{name}.json",
    licenseUrl:
      "https://raw.githubusercontent.com/shadcn-ui/ui/main/LICENSE.md",
    licenseSha256:
      "1564074e13439397221ffd522e2e504d56561994a23d371aa5e3ad43e4f5423f",
  },
  "@audiocn": {
    url: "https://www.audiocn.dev/r/{name}.json",
    // The commit of the installed files. The license file on main changes with
    // notices for files outside the registry. Move the commit and the hash
    // together after a person reads the new license.
    licenseUrl:
      "https://raw.githubusercontent.com/audiocn/ui/5cabbb915b25c9a7d545ccf7582a385a0def4404/license.md",
    licenseSha256:
      "3c63d059370ba162da15a3aeeba55eb9f2f197f7c41c2e85e6a4c342c9da7350",
  },
};
export type VendorRegistry = keyof typeof vendorRegistries;

export function vendorItem(name: string): {
  registry: VendorRegistry;
  item: string;
} {
  const match = name.match(/^(@[a-z0-9-]+)\/([a-z0-9-]+)$/);
  if (!match || !Object.hasOwn(vendorRegistries, match[1]!)) {
    throw new Error(
      `Unknown vendor item ${name}. Use @audiocn/<name> or @shadcn/<name>. Use ui:add for @coss items.`,
    );
  }
  return { registry: match[1] as VendorRegistry, item: match[2]! };
}

export async function vendorList(root: string) {
  const lists = await Promise.all(
    ["", ".project"].map(async (suffix) => {
      const filename = `scripts/vendor-components${suffix}.json`;
      const content = await readFile(path.join(root, filename), "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT" && suffix) {
            return "[]";
          }
          throw error;
        },
      );
      const names: unknown = JSON.parse(content);
      if (
        !Array.isArray(names) ||
        !names.every((name: unknown) => typeof name === "string")
      ) {
        throw new Error(
          `${filename} must be an array of qualified registry item names.`,
        );
      }
      for (const name of names as string[]) {
        vendorItem(name);
      }
      return names as string[];
    }),
  );
  return [...new Set(lists.flat())];
}

export function verifyVendorLicense(
  registry: VendorRegistry,
  content: string | Buffer,
) {
  if (
    createHash("sha256").update(content).digest("hex") !==
    vendorRegistries[registry].licenseSha256
  ) {
    throw new Error(
      `The ${registry} LICENSE is missing or changed. Restore the upstream LICENSE before installation.`,
    );
  }
}

interface VendorItem {
  type: string;
  dependencies?: string[];
  devDependencies?: string[];
  registryDependencies?: string[];
  files?: { type: string; target?: string; path: string; content?: string }[];
}

export async function checkVendorPackages(
  root: string,
  registry: VendorRegistry,
  names: string[],
) {
  const frontend = path.join(root, "client");
  const pkg = JSON.parse(
    await readFile(path.join(frontend, "package.json"), "utf8"),
  );
  const config = JSON.parse(
    await readFile(path.join(frontend, "components.json"), "utf8"),
  );
  const url: string =
    config.registries?.[registry] ?? vendorRegistries[registry].url;
  const seen = new Set<string>();
  const items = new Map<string, VendorItem>();
  const checkItem = async (name: string): Promise<void> => {
    if (seen.has(name)) {
      return;
    }
    seen.add(name);
    const item: VendorItem = JSON.parse(
      await registryText(url.replace("{name}", name)),
    );
    items.set(name, item);
    if (registry === "@shadcn") {
      const allowed = [
        "registry:ui",
        "registry:component",
        "registry:block",
        "registry:page",
        "registry:file",
        "registry:lib",
        "registry:hook",
      ];
      if (
        !allowed.includes(item.type) ||
        item.files?.some((file) => !allowed.includes(file.type))
      ) {
        throw new Error(
          `${registry}/${name}: Install only Base UI components, blocks, charts, hooks and libraries.`,
        );
      }
      for (const file of item.files ?? []) {
        if (
          file.target &&
          (file.target.includes("\\") ||
            file.target.startsWith("/") ||
            path.posix.normalize(file.target) !== file.target ||
            file.target.split("/").includes(".."))
        ) {
          throw new Error(`Unsafe shadcn file target: ${file.target}`);
        }
      }
    }
    if (
      registry === "@audiocn" &&
      (!["registry:lib", "registry:hook"].includes(item.type) ||
        item.files?.some(
          (file) =>
            !["registry:lib", "registry:hook"].includes(file.type) ||
            file.target,
        ))
    ) {
      throw new Error(
        `${registry}/${name}: Install only unchanged hooks and libraries. Put a coss-styled visual part in registry/ or project-registry/.`,
      );
    }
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
          `${registry}/${name} needs approval for npm package ${dependency}. No files or packages were installed.`,
        );
      }
    }
    for (const dependency of item.registryDependencies ?? []) {
      const parsed = vendorItem(
        registry === "@shadcn" && /^[a-z0-9-]+$/.test(dependency)
          ? `${registry}/${dependency}`
          : dependency,
      );
      if (parsed.registry !== registry) {
        throw new Error(
          `Check registry dependency ${dependency} of ${registry}/${name}.`,
        );
      }
      await checkItem(parsed.item);
    }
  };
  for (const name of names) {
    const parsed = vendorItem(`${registry}/${name}`);
    await checkItem(parsed.item);
  }
  return items;
}

export async function generateVendor(
  root: string,
  registry: VendorRegistry,
  names: string[],
) {
  const items = await checkVendorPackages(root, registry, names);
  const { cli, pin } = await pinnedRegistryCli(root);
  const frontend = path.join(root, "client");
  const pkg = JSON.parse(
    await readFile(path.join(frontend, "package.json"), "utf8"),
  );
  const config = JSON.parse(
    await readFile(path.join(frontend, "components.json"), "utf8"),
  );
  const directory = `src/features/core/ui/vendor/${registry.slice(1)}`;
  const url = config.registries?.[registry] ?? vendorRegistries[registry].url;
  const temporary = await mkdtemp(path.join(os.tmpdir(), "vendor-generate-"));
  try {
    const alias = `@/features/core/ui/vendor/${registry.slice(1)}`;
    config.aliases = {
      components: alias,
      ui: alias,
      utils: `${alias}/lib/utils`,
      lib: `${alias}/lib`,
      hooks: `${alias}/hooks`,
    };
    config.registries = registry === "@shadcn" ? {} : { [registry]: url };
    config.tailwind.css = `${directory}/seed.css`;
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
    await mkdir(path.join(temporary, directory), { recursive: true });
    await writeFile(
      path.join(temporary, config.tailwind.css),
      '@import "tailwindcss";\n',
    );
    let requested = names.map((name) => `${registry}/${name}`);
    if (registry === "@shadcn") {
      const registryFile = path.join(temporary, "shadcn-source.json");
      const files = [...items.values()]
        .flatMap((item) => item.files ?? [])
        .map((file) => ({
          ...file,
          ...(file.type === "registry:page"
            ? { type: "registry:component" }
            : {}),
          ...(file.target && !file.target.startsWith("@")
            ? { target: `${directory}/${file.target}` }
            : {}),
        }));
      await writeFile(
        registryFile,
        JSON.stringify({
          name: "shadcn-source",
          type: "registry:block",
          files,
        }),
      );
      requested = [registryFile];
    }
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
    generated.delete(config.tailwind.css);
    if (!generated.size) {
      throw new Error(`The CLI returned no ${registry} source.`);
    }
    for (const filename of generated.keys()) {
      if (
        !filename.startsWith(`${directory}/`) ||
        !/\.(ts|tsx|json)$/.test(filename) ||
        path.posix.normalize(filename) !== filename
      ) {
        throw new Error(`Unexpected vendor CLI source: ${filename}`);
      }
    }
    return { generated, pin };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function vendorFiles(root: string, registry: VendorRegistry) {
  const directory = `src/features/core/ui/vendor/${registry.slice(1)}`;
  const base = path.join(root, "client", directory);
  const files = new Map<string, Buffer>();
  const entries = await readdir(base, {
    recursive: true,
    withFileTypes: true,
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      return [];
    }
    throw error;
  });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      continue;
    }
    const filename = path.join(entry.parentPath, entry.name);
    if (!entry.isFile()) {
      throw new Error(`Not a vendor source file: ${filename}`);
    }
    files.set(
      path.posix.join(directory, path.relative(base, filename)),
      await readFile(filename),
    );
  }
  return files;
}
