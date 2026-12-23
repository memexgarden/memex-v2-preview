// Architecture rules about imports, feature boundaries, and what each role may use.
import path from "node:path";
import { declaresAbstractClass } from "./logic-classes.ts";
import { importVisitors, isListed, resolveImport } from "./paths.ts";
import type { FileDescription } from "./paths.ts";
import type {
  ArchitectureOptions,
  ClassDeclaration,
  NewExpression,
  Lookup,
  Node,
  Rule,
  TypeReference,
} from "./plugin-types.ts";
import { projectOptions } from "./project-options.ts";
import { workspacePackage } from "./workspaces.ts";
import {
  DOC,
  currentFile,
  importedFile,
  isCompositionFile,
  literalKeys,
  startOf,
} from "./architecture-shared.ts";

const LAYER_ROLES: Lookup = ["services", "storage", "logic", "ui", "handlers"];

/**
 * Another workspace is reachable only through its package name and an
 * explicit export of its package.json. Returns the problem, or null.
 */
function workspaceProblem(
  source: string,
  target: FileDescription,
): { messageId: string; data: Record<string, string> } | null {
  const workspace = path.relative(process.cwd(), target.workspace);
  const manifest = workspacePackage(target.workspace);
  if (!manifest || !source.startsWith(`${manifest.name}/`)) {
    return { messageId: "workspace", data: { source, workspace } };
  }
  const subpath = `./${source.slice(manifest.name.length + 1)}`;
  if (!manifest.exports.includes(subpath)) {
    return {
      messageId: "workspaceExport",
      data: { subpath, name: manifest.name, workspace },
    };
  }
  return null;
}

export const featureBoundaries: Rule<ArchitectureOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A feature imports another feature only through its types.ts files, and another workspace only through its package exports.",
    },
    schema: [{ type: "object" }],
    messages: {
      private:
        "'{{target}}' is private to the '{{feature}}' feature. Import its types.ts, move shared code to a shared feature, or use an event. " +
        DOC +
        " (Dependency flow).",
      sharedFeature:
        "'{{feature}}' is a shared feature of this project, so it imports only {{allowed}}. " +
        DOC +
        " (Layout of src/).",
      workspace:
        "'{{source}}' reaches into the {{workspace}} workspace. Import another workspace only through its package name and an export of its package.json. " +
        DOC +
        " (`common` workspace).",
      workspaceExport:
        "'{{subpath}}' is not an export of {{name}}. List it in `exports` of {{workspace}}/package.json, without a wildcard. " +
        DOC +
        " (`common` workspace).",
      testSupport:
        "'{{target}}' is a test support file, so only test code imports it. Move code that the product needs to another file. " +
        DOC +
        " (Layout of src/).",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const file = currentFile(context);
    if (!file) {
      return {};
    }

    // Playwright files and test setup in a `tests/` folder are not product code.
    const isProduct = !file.isTest && !file.inSrc.split("/").includes("tests");

    // Tests and composition roots may use any feature, but they reach another
    // workspace only through its package, as the code they test does.
    const checksFeatures =
      file.feature !== null &&
      !file.isTest &&
      !isCompositionFile(file, options);
    const shared = options.sharedFeatures ?? [];
    const sharedRoles = [
      ...(options.sharedRoles ?? []),
      ...projectOptions.sharedRoles,
    ];
    const feature = file.feature;
    return importVisitors((node, source) => {
      const target = importedFile(context, source);
      if (!target) {
        return;
      }
      if (isProduct && target.isTest) {
        context.report({
          node,
          messageId: "testSupport",
          data: { target: target.inSrc },
        });
        return;
      }
      if (target.workspace !== file.workspace) {
        const problem = workspaceProblem(source, target);
        if (problem) {
          context.report({ node, ...problem });
          return;
        }
      }
      // A feature has one owner in every workspace, so code of the same
      // feature in another workspace is its own code.
      if (
        !checksFeatures ||
        !feature ||
        !target.feature ||
        target.feature === feature ||
        (target.role === file.role && sharedRoles.includes(file.role))
      ) {
        return;
      }
      // Other features import a project's shared feature, so an import from it
      // can start a cycle. This also keeps the boundaries when a project lists
      // each feature.
      if (projectOptions.sharedFeatures.includes(feature)) {
        if (!shared.includes(target.feature)) {
          context.report({
            node,
            messageId: "sharedFeature",
            data: { feature, allowed: shared.join(", ") },
          });
        }
        return;
      }
      if (
        shared.includes(target.feature) ||
        projectOptions.sharedFeatures.includes(target.feature) ||
        target.base === "types"
      ) {
        return;
      }
      context.report({
        node,
        messageId: "private",
        data: { target: target.inSrc, feature: target.feature },
      });
    });
  },
};

export const layerImports: Rule<ArchitectureOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Storage and Service classes depend on no other layer and on no Service except a Core Service, and a Logic class imports no other Logic class except its abstract base class.",
    },
    schema: [{ type: "object" }],
    messages: {
      layer:
        "A file in {{from}}/ must not import from {{to}}/. " +
        DOC +
        " (Dependency flow).",
      service:
        "A file in {{from}}/ may depend on a Service of another feature only when it is a Core Service. Coordinate other Services in a Logic class. " +
        DOC +
        " (Class roles).",
      coreService:
        "'{{feature}}' and '{{target}}' both have a Core Service, and Core Services must not depend on each other. Coordinate them in a Logic class. " +
        DOC +
        " (Core Services).",
      ownService:
        "A file in {{from}}/ must not depend on '{{name}}', a Service of its own feature that it does not implement. Coordinate Services in a Logic class. " +
        DOC +
        " (Dependency flow).",
      collections:
        "A file in {{from}}/ must not use the App's Storage, Service, or Logic collections. " +
        DOC +
        " (Dependency flow).",
      logic:
        "A Logic class must not import another Logic class, except the abstract base class of its own feature that it extends. Use an event or a LogicPlugin. " +
        DOC +
        " (Dependency flow).",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const file = currentFile(context);
    if (!file?.feature || file.isTest) {
      return {};
    }

    const isolated = file.role === "storage" || file.role === "services";
    const templateCore = options.coreServiceFeatures ?? [];
    const allCore = [...templateCore, ...projectOptions.coreServiceFeatures];
    // Two Core Services that use each other start a cycle. This also keeps the
    // boundaries when a project lists each feature.
    const allowedCore = allCore.includes(file.feature) ? templateCore : allCore;
    const ownFeatureServices: { node: Node; name: string }[] = [];
    const implemented = new Set<string | undefined>();
    const logicImports: {
      node: Node;
      source: string;
      names: (string | undefined)[] | null;
    }[] = [];
    const extended = new Set<string | undefined>();
    const imports = importVisitors((node, source, names) => {
      const target = importedFile(context, source);
      if (!target?.feature) {
        return;
      }

      if (
        isolated &&
        file.base !== "types" &&
        target.feature === file.feature
      ) {
        for (const name of names ?? []) {
          if (name?.endsWith("ServiceInterface")) {
            ownFeatureServices.push({ node, name });
          }
        }
      }
      if (isolated && isListed(target, options.collectionTypeFiles ?? [])) {
        context.report({
          node,
          messageId: "collections",
          data: { from: file.role },
        });
        return;
      }
      if (
        isolated &&
        target.feature !== file.feature &&
        !allowedCore.includes(target.feature) &&
        (names ?? []).some((name) => name?.endsWith("ServiceInterface"))
      ) {
        context.report({
          node,
          messageId: allCore.includes(target.feature)
            ? "coreService"
            : "service",
          data: {
            from: file.role,
            feature: file.feature,
            target: target.feature,
          },
        });
        return;
      }
      if (
        isolated &&
        target.base !== "types" &&
        target.role !== file.role &&
        LAYER_ROLES.includes(target.role)
      ) {
        context.report({
          node,
          messageId: "layer",
          data: { from: file.role, to: target.role },
        });
        return;
      }
      if (file.base.endsWith("-logic") && target.base.endsWith("-logic")) {
        logicImports.push({ node, source, names });
      }
    });

    return {
      ...imports,
      ClassDeclaration(node: ClassDeclaration) {
        for (const item of node.implements ?? []) {
          implemented.add(item.expression?.name);
        }
        if (node.superClass?.type === "Identifier") {
          extended.add(node.superClass.name);
        }
      },
      // A Service file imports the interface that its class implements from
      // the same `types.ts` as a second Service's interface. Only the class
      // tells the two apart, so the check waits for the whole file.
      "Program:exit"() {
        for (const { node, name } of ownFeatureServices) {
          if (!implemented.has(name)) {
            context.report({
              node,
              messageId: "ownService",
              data: { from: file.role, name },
            });
          }
        }
        // A Logic class may extend an abstract one of its own feature. An import
        // that also takes anything else from that file is a dependency on it.
        for (const { node, source, names } of logicImports) {
          const target = resolveImport(
            context.filename ?? context.getFilename(),
            source,
          );
          const isBase =
            target !== null &&
            importedFile(context, source)?.feature === file.feature &&
            names?.length &&
            names.every(
              (name) =>
                name !== undefined &&
                extended.has(name) &&
                declaresAbstractClass(target, name),
            );
          if (!isBase) {
            context.report({ node, messageId: "logic" });
          }
        }
      },
    };
  },
};

export const globalPluginImports: Rule<ArchitectureOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A local Logic or LogicPlugin imports nothing from a global plugin module; it gets the reader of the plugin in deps.",
    },
    schema: [{ type: "object" }],
    messages: {
      global:
        "'{{file}}' must not import '{{target}}', a global plugin. A local Logic gets only the reader of a global plugin in `deps`. Import its reader type from types.ts. " +
        DOC +
        " (Dependency flow).",
    },
  },
  create(context) {
    const file = currentFile(context);
    if (
      !file?.feature ||
      file.isTest ||
      !file.workspace.endsWith("/client") ||
      !(
        file.base.endsWith("-logic") ||
        (file.base.endsWith("-plugin") && !file.base.endsWith("-global-plugin"))
      )
    ) {
      return {};
    }

    return importVisitors((node, source) => {
      const target = importedFile(context, source);
      if (target?.base.endsWith("-global-plugin")) {
        context.report({
          node,
          messageId: "global",
          data: { file: file.file, target: target.file },
        });
      }
    });
  },
};

export const serviceImplementations: Rule<ArchitectureOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Only composition roots and tests import a Service implementation; other code depends on its interface.",
    },
    schema: [{ type: "object" }],
    messages: {
      implementation:
        "Import the Service's interface from types.ts instead of its implementation '{{target}}'. Only composition roots construct Services. " +
        DOC +
        " (Application setup).",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const file = currentFile(context);
    if (!file || file.isTest || isCompositionFile(file, options)) {
      return {};
    }

    return importVisitors((node, source) => {
      const target = importedFile(context, source);
      if (target?.role === "services" && target.base !== "types") {
        context.report({
          node,
          messageId: "implementation",
          data: { target: target.inSrc },
        });
      }
    });
  },
};

export const noConstruction: Rule<ArchitectureOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Only composition roots construct Service, Storage, and Logic instances.",
    },
    schema: [{ type: "object" }],
    messages: {
      construct:
        "Do not construct '{{name}}' here. Composition roots construct Services, Storage, and backend Logic; the owning hook constructs UI Logic. " +
        DOC +
        " (Application setup).",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const file = currentFile(context);
    if (!file || file.isTest || isCompositionFile(file, options)) {
      return {};
    }

    return {
      NewExpression(node: NewExpression) {
        const name =
          node.callee.type === "Identifier" ? (node.callee.name ?? "") : "";
        if (/(?:Service|Storage|Logic)$/.test(name)) {
          context.report({ node, messageId: "construct", data: { name } });
        }
      },
    };
  },
};

export const handlerDependencies: Rule<ArchitectureOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A handler calls backend Logic. It takes no Storage, and no Service except a Core Service in `core`.",
    },
    schema: [{ type: "object" }],
    messages: {
      service:
        "A handler must not use the Service '{{key}}'. Call a backend Logic class, which uses the Service. " +
        DOC +
        " (Backend handlers).",
      collection:
        "A handler must not take '{{name}}'. Select the Logic classes that it calls with Pick<BackendLogic, ...>. " +
        DOC +
        " (Backend handlers).",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const file = currentFile(context);
    if (file?.role !== "handlers" || file.isTest) {
      return {};
    }

    const serviceCollections = options.serviceCollections ?? [];
    const storageCollections = options.storageCollections ?? [];
    const readsSession = isListed(file, options.sessionFiles ?? []);
    // A `Pick` records where its Service collection starts. The visitor
    // reaches that collection next, and must not report it as a whole one.
    const pickedAt = new Set();

    return {
      TSTypeReference(node: TypeReference) {
        const name = node.typeName?.name;
        if (storageCollections.includes(name)) {
          context.report({ node, messageId: "collection", data: { name } });
          return;
        }
        if (readsSession) {
          return;
        }

        if (name === "Pick") {
          const typeArguments = node.typeArguments ?? node.typeParameters;
          const [collection, keys] = typeArguments?.params ?? [];
          if (!serviceCollections.includes(collection?.typeName?.name)) {
            return;
          }
          pickedAt.add(startOf(collection));
          for (const key of literalKeys(keys)) {
            if (
              !(options.coreServices ?? []).some((service) => service === key)
            ) {
              context.report({ node, messageId: "service", data: { key } });
            }
          }
          return;
        }
        if (serviceCollections.includes(name) && !pickedAt.has(startOf(node))) {
          context.report({ node, messageId: "collection", data: { name } });
        }
      },
    };
  },
};
