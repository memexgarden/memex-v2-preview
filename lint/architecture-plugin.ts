/**
 * Lint rules for the class roles, feature layout, and dependency direction in
 * docs/agents/code-architecture.md. They use the standard ESLint rule API, so
 * oxlint (through `jsPlugins`) and ESLint can both load this plugin.
 *
 * These rules describe the architecture's shape. Rules about specific
 * technology choices live in stack-plugin.ts.
 */
import type { Plugin } from "./plugin-types.ts";
import {
  featureBoundaries,
  globalPluginImports,
  handlerDependencies,
  layerImports,
  noConstruction,
  serviceImplementations,
} from "./architecture-imports.ts";
import { ownStorage } from "./architecture-storage.ts";
import { logicInputs } from "./architecture-inputs.ts";
import {
  apiReads,
  apiWrites,
  cacheMapReads,
  removedNames,
} from "./api-access.ts";
import { logicSelfInitialize } from "./logic-self-initialize.ts";
import { logicSignal } from "./logic-signal.ts";
import { logMessages } from "./architecture-logging.ts";
import {
  constructorDeps,
  fileLayout,
  roleNaming,
  transactionScope,
} from "./architecture-layout.ts";

const plugin: Plugin = {
  meta: { name: "architecture" },
  rules: {
    "feature-boundaries": featureBoundaries,
    "layer-imports": layerImports,
    "global-plugin-imports": globalPluginImports,
    "service-implementations": serviceImplementations,
    "no-construction": noConstruction,
    "own-storage": ownStorage,
    "handler-dependencies": handlerDependencies,
    "role-naming": roleNaming,
    "constructor-deps": constructorDeps,
    "file-layout": fileLayout,
    "transaction-scope": transactionScope,
    "log-messages": logMessages,
    "logic-inputs": logicInputs,
    "logic-signal": logicSignal,
    "logic-self-initialize": logicSelfInitialize,
    "api-writes": apiWrites,
    "api-reads": apiReads,
    "cache-map-reads": cacheMapReads,
    "removed-names": removedNames,
  },
};

export default plugin;
