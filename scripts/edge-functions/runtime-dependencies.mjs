import { readFile } from "node:fs/promises";
import { URL } from "node:url";

const { dependencies: runtimeVersions } = JSON.parse(
  await readFile(
    new URL(
      "../../client/touchpoints/self-hosting/runtime-dependencies/package.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

/**
 * The import path of an `npm:` specifier, and with `pinned` its exact version.
 * An unversioned import and a major resolve to the runtime's own pin.
 */
export function npmDependency(specifier, pinned = false) {
  const match =
    /^npm:(?<name>(?:@[^/@]+\/)?[^/@]+)(?:@(?<version>[^/]+))?(?<subpath>\/.*)?$/.exec(
      specifier,
    );
  if (!match) throw new Error("Unsupported npm specifier: " + specifier);
  const { name, version, subpath = "" } = match.groups;
  const dependency = { name, path: name + subpath };
  if (!pinned) return dependency;
  const pin =
    version && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)
      ? version
      : runtimeVersions[name];
  if (!pin || (version && version !== pin && version !== pin.split(".")[0])) {
    throw new Error(
      "Missing a compatible locked runtime dependency for " + specifier,
    );
  }
  return { ...dependency, pin };
}
