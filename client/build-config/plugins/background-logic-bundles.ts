import { readdirSync, readFileSync } from "fs";
import { resolve } from "path";
import type { Plugin } from "vite";
import { normalizeDependencyPath } from "../dev/watch-dependency-filter.mjs";

const BACKGROUND_ENTRY_NAME = "background";

// A `test-` file is test support, which product code must not import.
const BACKGROUND_LOGIC_PATTERN =
  /\/(?:client\/)?(?:src|touchpoints\/[^/]+\/src)\/features\/[^/]+\/logic\/(?!test-)[^/]+-background-logic\.ts$/;

// The web app creates these itself, in its own runtime. The extension
// background worker does not run them.
const WEB_ONLY_BACKGROUND_LOGIC: Record<string, string> = {
  "client/src/features/blog/logic/blog-background-logic.ts":
    "Only the blog route of the website (blog-post-route.tsx) creates it.",
  "client/src/features/auth/logic/connect-instance-approval-background-logic.ts":
    "Only the web composition roots (web-platform-setup.ts, public-frontend-app.ts) create it, for the connect page of the web app.",
  "client/src/features/entitlements/logic/onboarding-offer-background-logic.ts":
    "The web app creates it over window storage for the onboarding offer.",
  "client/src/features/demo-mode/logic/demo-shadow-background-logic.ts":
    "Demo context creates it in the browser page for demo mode.",
  "client/src/features/demo-mode/logic/landing-demo-session-background-logic.ts":
    "Web platform setup creates it for the landing page demo.",
  "client/src/features/marketing-image/logic/marketing-image-background-logic.ts":
    "Only the public website runtime (create-public-website-runtime.ts) creates it.",
  "client/src/features/website-session/logic/website-session-background-logic.ts":
    "Web touchpoint creates it for the website session.",
};

interface ModuleInfoLike {
  isEntry: boolean;
  importedIds: readonly string[];
  dynamicallyImportedIds: readonly string[];
}

interface BundleContextLike {
  getModuleIds(): IterableIterator<string>;
  getModuleInfo(id: string): ModuleInfoLike | null;
}

function cleanId(id: string): string {
  return normalizeDependencyPath(id.replace(/^\0+/, "").split("?")[0]);
}

function isBackgroundLogicId(id: string): boolean {
  return BACKGROUND_LOGIC_PATTERN.test(cleanId(id));
}

function entryName(id: string): string {
  const base = cleanId(id).split("/").pop() ?? id;
  return base.replace(/\.[^.]+$/, "");
}

function expectedClassName(file: string): string {
  const base = (file.split("/").pop() ?? file).replace(/\.ts$/, "");
  return base
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function listBackgroundLogicFiles(rootDir: string): string[] {
  const featuresDir = resolve(rootDir, "client/src/features");
  return readdirSync(featuresDir, { recursive: true, encoding: "utf8" })
    .map((file) => `client/src/features/${file.split("\\").join("/")}`)
    .filter((file) => BACKGROUND_LOGIC_PATTERN.test(`/${file}`))
    .sort();
}

/**
 * Walks static and dynamic imports from an entry. Returns for each reached
 * module the module it was reached from, to rebuild an import chain.
 */
function walkEntry(
  context: BundleContextLike,
  entryId: string,
): Map<string, string | null> {
  const parents = new Map<string, string | null>([[entryId, null]]);
  const queue = [entryId];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    const info = context.getModuleInfo(current);
    for (const next of [
      ...(info?.importedIds ?? []),
      ...(info?.dynamicallyImportedIds ?? []),
    ]) {
      if (!parents.has(next)) {
        parents.set(next, current);
        queue.push(next);
      }
    }
  }
  return parents;
}

function chainTo(parents: Map<string, string | null>, id: string): string[] {
  const chain: string[] = [];
  let current: string | null | undefined = id;
  while (current != null) {
    chain.push(current);
    current = parents.get(current);
  }
  return chain.reverse();
}

export function findBackgroundLogicBundleProblems({
  context,
  rootDir,
}: {
  context: BundleContextLike;
  rootDir: string;
}): string[] {
  const root = `${normalizeDependencyPath(rootDir)}/`;
  const relative = (id: string) => cleanId(id).replace(root, "");
  const problems: string[] = [];
  const entryIds = Array.from(context.getModuleIds()).filter(
    (id) => context.getModuleInfo(id)?.isEntry,
  );
  const backgroundReached = new Set<string>();
  let sawBackgroundEntry = false;

  for (const entryId of entryIds) {
    const name = entryName(entryId);
    const parents = walkEntry(context, entryId);
    const reached = Array.from(parents.keys()).filter(isBackgroundLogicId);
    if (name === BACKGROUND_ENTRY_NAME) {
      sawBackgroundEntry = true;
      for (const id of reached) backgroundReached.add(relative(id));
      continue;
    }
    for (const id of reached) {
      problems.push(
        [
          `Background Logic is not allowed in the ${name} bundle: ${relative(id)}`,
          `Import chain: ${chainTo(parents, id).map(relative).join(" -> ")}`,
        ].join("\n"),
      );
    }
  }

  if (!sawBackgroundEntry) return problems;

  const files = listBackgroundLogicFiles(rootDir);
  for (const file of files) {
    if (file in WEB_ONLY_BACKGROUND_LOGIC) {
      if (backgroundReached.has(file)) {
        problems.push(
          `${file} is listed as web-only but the extension background worker reaches it. Remove it from the web-only list.`,
        );
      }
    } else if (!backgroundReached.has(file)) {
      problems.push(
        `${file} is Background Logic but the extension background worker does not register it. Register it in client/src/features/core/live/background-worker/ or list it as web-only with a reason.`,
      );
    }
    const className = expectedClassName(file);
    const source = readFileSync(resolve(rootDir, file), "utf8");
    // Case-insensitive so that an acronym such as GlobalUIBackgroundLogic
    // matches global-ui-background-logic.ts.
    if (!new RegExp(`\\bclass\\s+${className}\\b`, "i").test(source)) {
      problems.push(
        `${file} must export a class named ${className}, the PascalCase of the file name.`,
      );
    }
  }
  for (const file of Object.keys(WEB_ONLY_BACKGROUND_LOGIC)) {
    if (!files.includes(file)) {
      problems.push(
        `${file} is listed as web-only but is no longer a Background Logic file. Remove it from the web-only list.`,
      );
    }
  }
  return problems;
}

export function createBackgroundLogicBundlesPlugin({
  rootDir,
  target,
}: {
  rootDir: string;
  target: string | undefined;
}): Plugin {
  return {
    name: "background-logic-bundles",
    generateBundle() {
      const problems = findBackgroundLogicBundleProblems({
        context: this,
        rootDir,
      });
      if (problems.length > 0) {
        throw new Error(
          [
            `Background Logic must stay in the extension background bundle (build target: ${target ?? "all"}).`,
            ...problems,
          ].join("\n"),
        );
      }
    },
  };
}
