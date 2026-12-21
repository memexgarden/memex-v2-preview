/**
 * Rules for server data in the frontend, from docs/agents/ui-server-data.md. A write goes through a global plugin, which merges
 * the change envelope of its response. A screen reads server data from a
 * global plugin, not with its own request.
 */
import { readFileSync } from "node:fs";
import type {
  AstNode,
  CallExpression,
  MemberExpression,
  Rule,
  VariableDeclarator,
} from "./plugin-types.ts";
import { currentFile } from "./architecture-shared.ts";
import {
  projectOptions,
  type LocalLoad,
  type NoCacheRoute,
} from "./project-options.ts";

const DOC = "See docs/agents/ui-server-data.md.";
const WRITES = new Set(["$post", "$put", "$patch", "$delete"]);

/** The template's lists. A project adds to them in `lint.project.json`. */
const templateLists = JSON.parse(
  readFileSync(new URL("api-route-lists.json", import.meta.url), "utf8"),
) as { noCacheRoutes: NoCacheRoute[]; localLoads: LocalLoad[] };
const noCacheRoutes = new Set(
  [...templateLists.noCacheRoutes, ...projectOptions.noCacheRoutes].map(
    ({ route }) => route,
  ),
);
const localLoads = [...templateLists.localLoads, ...projectOptions.localLoads];

/** Names that a change envelope replaced, and the names a project deleted. */
const REMOVED_NAMES = new Set([
  "apiWriteEvents",
  "ApiWriteEvent",
  "ApiWriteEvents",
  ...projectOptions.removedNames,
]);

const propertyName = (node: AstNode | undefined): string | null => {
  if (!node) {
    return null;
  }
  if (node.type === "Identifier" || node.type === "PrivateIdentifier") {
    return node.name ?? null;
  }
  return typeof node.value === "string" ? node.value : null;
};

/** Constants of a file that hold a part of the API client, by name. */
type Aliases = Map<string, AstNode>;

const unwrap = (node: AstNode | null | undefined): AstNode | undefined => {
  let current = node ?? undefined;
  while (
    current &&
    (current.type === "TSAsExpression" ||
      current.type === "TSNonNullExpression" ||
      current.type === "TSSatisfiesExpression")
  ) {
    current = current.expression;
  }
  return current;
};

/**
 * The route of an API client call such as `this.deps.api.notes[":noteId"].$put`:
 * `PUT /api/notes/:noteId`. A chain can start at a constant of the file, such
 * as `const endpoint = this.deps.api.notes`. Null when the chain does not
 * start at `api`.
 */
function apiRoute(node: MemberExpression, aliases: Aliases): string | null {
  const method = propertyName(node.property)?.slice(1).toUpperCase();
  const segments: string[] = [];
  const route = () => `${method} /api/${segments.join("/")}`.replace(/\/$/, "");
  const seen = new Set<string>();
  let object: AstNode | undefined = unwrap(node.object);
  while (object) {
    if (object.type === "Identifier") {
      if (object.name === "api") {
        return route();
      }
      const alias = object.name ? aliases.get(object.name) : undefined;
      if (!alias || seen.has(object.name ?? "")) {
        return null;
      }
      seen.add(object.name ?? "");
      object = unwrap(alias);
      continue;
    }
    if (object.type !== "MemberExpression") {
      return null;
    }
    const name = propertyName(object.property);
    if (name === "api" && !object.computed) {
      return route();
    }
    segments.unshift(name ?? "?");
    object = unwrap(object.object);
  }
  return null;
}

function collectAlias(aliases: Aliases, node: VariableDeclarator): void {
  const init = unwrap(node.init);
  if (
    node.id.type === "Identifier" &&
    node.id.name &&
    (init?.type === "MemberExpression" || init?.type === "Identifier")
  ) {
    aliases.set(node.id.name, init);
  }
}

/**
 * Product code of the frontend. A test and a fixture in a `tests/` folder seed
 * data through the API, as docs/agents/testing.md says.
 */
function frontendSource(file: ReturnType<typeof currentFile>) {
  return file &&
    !file.isTest &&
    !file.inSrc.split("/").includes("tests") &&
    file.workspace.endsWith("client")
    ? file
    : null;
}

const isGlobalPlugin = (base: string) => base.endsWith("-global-plugin");

export const apiWrites: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A write to the API goes through a global plugin, which merges its changes.",
    },
    schema: [],
    messages: {
      write:
        "Send `{{route}}` from a write method of a `*-global-plugin.ts`, which changes the cache first and merges the change envelope of the response. A route that changes no cached data goes in `noCacheRoutes` of lint.project.json, with the reason. " +
        DOC,
    },
  },
  create(context) {
    const file = frontendSource(currentFile(context));
    if (!file || isGlobalPlugin(file.base)) {
      return {};
    }
    const aliases: Aliases = new Map();
    return {
      VariableDeclarator: (node: VariableDeclarator) =>
        collectAlias(aliases, node),
      MemberExpression(node: MemberExpression) {
        const name = propertyName(node.property);
        if (!name || !WRITES.has(name)) {
          return;
        }
        const route = apiRoute(node, aliases);
        if (route && !noCacheRoutes.has(route)) {
          context.report({ node, messageId: "write", data: { route } });
        }
      },
    };
  },
};

export const apiReads: Rule = {
  meta: {
    type: "problem",
    docs: {
      description: "A screen reads server data from a global plugin.",
    },
    schema: [],
    messages: {
      read:
        "Load `{{route}}` in a `*-global-plugin.ts`, and read it through the plugin's reader. A Logic that loads data for one short task, data too large to keep, or data that changes faster than a cache can follow goes in `localLoads` of lint.project.json, with the reason. " +
        DOC,
    },
  },
  create(context) {
    const file = frontendSource(currentFile(context));
    if (!file || isGlobalPlugin(file.base)) {
      return {};
    }
    const path = `${file.workspace.split("/").at(-1)}/src/${file.inSrc}`;
    if (localLoads.some((load) => load.file === path)) {
      return {};
    }
    const aliases: Aliases = new Map();
    return {
      VariableDeclarator: (node: VariableDeclarator) =>
        collectAlias(aliases, node),
      MemberExpression(node: MemberExpression) {
        if (propertyName(node.property) !== "$get") {
          return;
        }
        const route = apiRoute(node, aliases);
        if (route) {
          context.report({ node, messageId: "read", data: { route } });
        }
      },
    };
  },
};

const MAP_READS = new Set(["values", "keys", "entries"]);

export const cacheMapReads: Rule = {
  meta: {
    type: "problem",
    docs: {
      description: "A component reads one entity of a cache map, not the map.",
    },
    schema: [],
    messages: {
      map:
        "Do not read the whole `{{name}}` in a component: each write to the cache then renders it again. Keep a list of IDs in the state, give each row an ID, and let the row read its own entity. " +
        DOC,
    },
  },
  create(context) {
    const file = frontendSource(currentFile(context));
    if (!file || !file.file.endsWith(".tsx")) {
      return {};
    }
    return {
      CallExpression(node: CallExpression) {
        const { callee } = node;
        if (
          callee.type !== "MemberExpression" ||
          callee.object?.type !== "Identifier" ||
          callee.object.name !== "Object" ||
          !MAP_READS.has(propertyName(callee.property) ?? "")
        ) {
          return;
        }
        const argument = node.arguments[0];
        const name =
          argument?.type === "MemberExpression"
            ? propertyName(argument.property)
            : argument?.type === "Identifier"
              ? (argument.name ?? null)
              : null;
        if (name?.endsWith("ById")) {
          context.report({ node, messageId: "map", data: { name } });
        }
      },
    };
  },
};

export const removedNames: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Writes return their changes. Code does not reload after a write.",
    },
    schema: [],
    messages: {
      name:
        "`{{name}}` was removed: each write returns its changes in a change envelope, and the global plugins merge them. " +
        DOC,
      invalidate:
        "Do not reload after a write. The write's response has its changes, and the plugin merges them. " +
        DOC,
    },
  },
  create(context) {
    const file = currentFile(context);
    if (!file) {
      return {};
    }
    return {
      Identifier(node: AstNode) {
        if (node.name && REMOVED_NAMES.has(node.name)) {
          context.report({
            node,
            messageId: "name",
            data: { name: node.name },
          });
        }
      },
      CallExpression(node: CallExpression) {
        const { callee } = node;
        if (
          callee.type === "MemberExpression" &&
          propertyName(callee.property) === "invalidate"
        ) {
          context.report({ node, messageId: "invalidate" });
        }
      },
    };
  },
};
