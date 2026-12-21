// The "before" screens of a branch for `pnpm run ui:screens`, kept outside
// Git in `.cache/ui-screens/<branch>/` until the branch's pull request is
// merged or closed (`pnpm run ui:screens --prune`).
//
// `--before` takes the screens when the problem shows, before the fix, and
// adds them here. `--ref <base>` then uses a stored screen in place of the
// same route at the base, and runs the base only for the routes that the
// store does not have. The screens that the base gives are added too, so a
// later `--ref` does not run the base for them again.
import { spawnSync } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/** Where a stored screen came from. `ui:screens` writes it into each JSON. */
export interface Capture {
  /**
   * `before`: `--before` took it on the branch when the problem showed.
   * `base`: an earlier `--ref` took it at the base commit.
   */
  kind: "before" | "base";
  /** The commit the screens were taken on. */
  commit: string;
  /** The checkout had changes that were not committed. */
  changes: boolean;
  capturedAt: string;
}

export interface StoredScreen {
  route: string;
  state?: string;
  capture?: Capture;
  results?: { file?: string }[];
}

export interface BeforeStore {
  branch: string;
  /** `.cache/ui-screens/<branch>` */
  directory: string;
}

const storeRoot = (root: string) => path.join(root, ".cache/ui-screens");

export function branchStore(root: string, branch: string): BeforeStore {
  return {
    branch,
    // Each branch name gives another folder name.
    directory: path.join(storeRoot(root), encodeURIComponent(branch)),
  };
}

async function readScreens(
  directory: string,
): Promise<Map<string, StoredScreen>> {
  const names = await readdir(directory).catch(() => []);
  const screens = new Map<string, StoredScreen>();
  for (const name of names.filter((entry) => entry.endsWith(".json"))) {
    if (name === "store.json" || name === "request.json") {
      continue;
    }
    screens.set(
      name.slice(0, -".json".length),
      JSON.parse(
        await readFile(path.join(directory, name), "utf8"),
      ) as StoredScreen,
    );
  }
  return screens;
}

/** The stored screens, by file stem. */
export const storedScreens = (store: BeforeStore) =>
  readScreens(store.directory);

/**
 * Copies the screens of a capture folder into another folder, or into the
 * same one, each JSON with `extra` in it. `only` limits it to some stems.
 */
export async function copyScreens(
  from: string,
  to: string,
  extra: (screen: StoredScreen) => object,
  only: (stem: string) => boolean = () => true,
): Promise<string[]> {
  await mkdir(to, { recursive: true });
  const copied = [];
  for (const [stem, screen] of await readScreens(from)) {
    if (!only(stem)) {
      continue;
    }
    for (const result of screen.results ?? []) {
      // `from` and `to` are the same folder when only the JSON changes.
      if (result.file && path.resolve(from) !== path.resolve(to)) {
        await cp(path.join(from, result.file), path.join(to, result.file));
      }
    }
    await writeFile(
      path.join(to, `${stem}.json`),
      `${JSON.stringify({ ...screen, ...extra(screen) }, null, 2)}\n`,
    );
    copied.push(stem);
  }
  return copied;
}

/** Adds the screens of a capture folder to the store; a stem is replaced. */
export async function addToStore(
  store: BeforeStore,
  from: string,
  capture: Capture,
  only?: (stem: string) => boolean,
): Promise<string[]> {
  await mkdir(store.directory, { recursive: true });
  await writeFile(
    path.join(store.directory, "store.json"),
    `${JSON.stringify({ branch: store.branch })}\n`,
  );
  return copyScreens(from, store.directory, () => ({ capture }), only);
}

/** Whether `commit` contains `base`; false when either is unknown. */
export function containsCommit(root: string, commit: string, base: string) {
  return (
    spawnSync("git", ["merge-base", "--is-ancestor", base, commit], {
      cwd: root,
    }).status === 0
  );
}

/**
 * Removes the store of each branch that no longer exists here, or whose pull
 * requests are all merged or closed. Keeps a store when `gh` cannot tell,
 * and says so.
 */
export async function pruneStores(
  root: string,
  log: (line: string) => void,
): Promise<void> {
  const directory = storeRoot(root);
  for (const entry of await readdir(directory).catch(() => [])) {
    const home = path.join(directory, entry);
    const meta = await readFile(path.join(home, "store.json"), "utf8").catch(
      () => null,
    );
    if (meta === null) {
      continue;
    }
    const { branch } = JSON.parse(meta) as { branch: string };
    const exists =
      spawnSync(
        "git",
        ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
        { cwd: root },
      ).status === 0;
    if (!exists) {
      await rm(home, { recursive: true, force: true });
      log(`Removed ${entry}: the branch ${branch} is gone.`);
      continue;
    }
    const list = spawnSync(
      "gh",
      ["pr", "list", "--head", branch, "--state", "all", "--json", "state"],
      { cwd: root, encoding: "utf8" },
    );
    if (list.status !== 0) {
      log(`Kept ${entry}: gh could not list its pull requests.`);
      continue;
    }
    const states = (JSON.parse(list.stdout) as { state: string }[]).map(
      (pr) => pr.state,
    );
    if (states.length > 0 && !states.includes("OPEN")) {
      await rm(home, { recursive: true, force: true });
      log(
        `Removed ${entry}: its pull request is ${states.join(", ").toLowerCase()}.`,
      );
    } else {
      log(
        `Kept ${entry}: ${states.length > 0 ? "its pull request is open" : "it has no pull request yet"}.`,
      );
    }
  }
}

/**
 * The screens of the base in `outputDirectory`: each stored route from the
 * branch's before store, and the other routes from the base commit, which are
 * then stored too. Each JSON says where it came from in `before`. A detached
 * HEAD has no store, so the base gives each route, as before the store
 * existed. `capture` takes routes at the commit; no route means each route.
 */
export async function baseScreens({
  root,
  store,
  commit,
  routes,
  outputDirectory,
  capture,
  log,
}: {
  root: string;
  store: BeforeStore | undefined;
  commit: string;
  routes: string[];
  outputDirectory: string;
  capture: (routes: string[], commit: string) => Promise<void>;
  log: (line: string) => void;
}): Promise<void> {
  const markCapturedNow = () =>
    copyScreens(outputDirectory, outputDirectory, () => ({
      before: { origin: "captured now", commit },
    }));
  if (!store) {
    log("No before store: HEAD is detached, so the base gives each route.");
    await capture(routes, commit);
    await markCapturedNow();
    return;
  }
  const stored = [...(await storedScreens(store))].filter(
    ([, screen]) => routes.length === 0 || routes.includes(screen.route),
  );
  const storedStems = new Set(stored.map(([stem]) => stem));
  const storedRoutes = new Set(stored.map(([, screen]) => screen.route));
  const missing = routes.filter((route) => !storedRoutes.has(route));
  if (routes.length === 0 || missing.length > 0) {
    await capture(missing, commit);
    await addToStore(
      store,
      outputDirectory,
      {
        kind: "base",
        commit,
        changes: false,
        capturedAt: new Date().toISOString(),
      },
      (stem) => !storedStems.has(stem),
    );
    await markCapturedNow();
  }
  await copyScreens(
    store.directory,
    outputDirectory,
    (screen) => ({
      before: {
        origin: "stored",
        ...screen.capture,
        // Taken on a branch that did not have this base yet.
        olderBase: screen.capture
          ? !containsCommit(root, screen.capture.commit, commit)
          : true,
      },
    }),
    (stem) => storedStems.has(stem),
  );
  for (const [stem, screen] of stored) {
    log(
      `${stem}: stored ${screen.capture?.kind ?? ""} screens, taken on ${screen.capture?.commit.slice(0, 10) ?? "an unknown commit"}`,
    );
  }
  if (routes.length === 0 || missing.length > 0) {
    log(`Taken at ${commit.slice(0, 10)} now: the other screens.`);
  }
}
