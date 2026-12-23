// The rule that a feature uses its own Storage and, when the project allows
// Storage contracts, the methods it selects from another feature's contract.
import { camelCase, importTypeName } from "./paths.ts";
import { projectOptions } from "./project-options.ts";
import type {
  ArchitectureOptions,
  AstNode,
  ImportDeclaration,
  ImportType,
  Rule,
  TypeReference,
} from "./plugin-types.ts";
import {
  DOC,
  currentFile,
  importedFile,
  isCompositionFile,
  literalKeys,
} from "./architecture-shared.ts";

const STORAGE_TYPE = /Storage(?:Interface)?$/;

/** The keys of `Pick<Type, "a" | "b">` when `node` is its first argument. */
function pickedKeys(node: AstNode): unknown[] | null {
  const instantiation = node.parent as AstNode | undefined;
  const pick = instantiation?.parent as TypeReference | undefined;
  const params = (pick?.typeArguments ?? pick?.typeParameters)?.params;
  if (pick?.typeName?.name !== "Pick" || params?.[0] !== node) {
    return null;
  }
  const keys = literalKeys(params[1]);
  return keys.length > 0 ? keys : null;
}

/** The key of `Type["key"]` when `node` is its object type. */
function indexedKey(node: AstNode): unknown {
  const parent = node.parent as
    (AstNode & { objectType?: AstNode; indexType?: AstNode }) | undefined;
  if (parent?.type !== "TSIndexedAccessType" || parent.objectType !== node) {
    return null;
  }
  return parent.indexType?.type === "TSLiteralType"
    ? parent.indexType.literal?.value
    : null;
}

/** The name in the source file of a named type or an `import()` expression. */
const typeName = (node: AstNode | undefined) =>
  node?.type === "TSImportType"
    ? importTypeName(node as ImportType)
    : (node as TypeReference | undefined)?.typeName?.name;

interface ForeignStorage {
  imported: string;
  owner: string;
}

export const ownStorage: Rule<ArchitectureOptions> = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A feature uses its own Storage. With `storageContracts`, it may also use the methods that it selects from another feature's public Storage interface.",
    },
    schema: [{ type: "object" }],
    messages: {
      foreign:
        "Storage '{{key}}' belongs to another feature. Code in '{{feature}}' may select only Storage whose key starts with '{{prefix}}'. " +
        DOC +
        " (Dependency flow).",
      collection:
        "Code in '{{feature}}' must not use the whole '{{name}}' collection. Select its own Storage by key. " +
        DOC +
        " (Dependency flow).",
      select:
        "Select the methods that this code uses with Pick<{{name}}, ...>. The whole Storage of another feature is not available. " +
        DOC +
        " (Dependency flow).",
      owner:
        "'{{name}}' is Storage of the '{{owner}}' feature. Code in '{{feature}}' uses only its own Storage, and another feature's Storage only inside a transaction. " +
        DOC +
        " (Dependency flow).",
      contract:
        "'{{name}}' is not a public Storage contract. Use the <Name>StorageInterface that the '{{owner}}' feature publishes in its types.ts. " +
        DOC +
        " (Dependency flow).",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const file = currentFile(context);
    const exempt = options.exemptFeatures ?? [];
    if (
      !file?.feature ||
      file.isTest ||
      exempt.includes(file.feature) ||
      isCompositionFile(file, options)
    ) {
      return {};
    }

    const feature = file.feature;
    const prefix = camelCase(feature);
    const collections = options.storageCollections ?? [];
    // An entry such as `App.storage` names the collection `App["storage"]`.
    const memberCollections = collections.filter((name) => name?.includes("."));
    /** Local name to the imported name and the feature that owns it. */
    const foreign = new Map<string, ForeignStorage>();
    /** Local name of an imported collection, or of `App` in `App.storage`. */
    const aliases = new Map<string, string>();
    const roots = new Set(collections.map((name) => name?.split(".")[0]));
    const importedName = (local: string) => aliases.get(local) ?? local;

    const reportForeignKeys = (node: AstNode, keys: unknown[]) => {
      for (const key of keys) {
        if (typeof key === "string" && !key.startsWith(prefix)) {
          context.report({
            node,
            messageId: "foreign",
            data: { key, feature, prefix },
          });
        }
      }
    };

    /** A collection may only be narrowed to this feature's keys. */
    const checkCollection = (node: AstNode, name: string) => {
      const key = indexedKey(node);
      if (key !== null) {
        reportForeignKeys(node, [key]);
        return;
      }
      const keys = pickedKeys(node);
      if (keys) {
        reportForeignKeys(node, keys);
        return;
      }
      context.report({
        node,
        messageId: "collection",
        data: { feature, name },
      });
    };

    /** Another feature's Storage that code imports from `source`. */
    const foreignStorage = (
      source: string,
      imported: string | undefined,
    ): ForeignStorage | null => {
      const owner = importedFile(context, source)?.feature;
      return imported &&
        STORAGE_TYPE.test(imported) &&
        owner &&
        owner !== feature &&
        !exempt.includes(owner)
        ? { imported, owner }
        : null;
    };

    const checkType = (
      node: TypeReference,
      storage: ForeignStorage | null | undefined,
    ) => {
      const name = typeName(node) ?? "";
      if ((options.propsTypes ?? []).includes(name)) {
        const typeArguments = node.typeArguments ?? node.typeParameters;
        reportForeignKeys(node, literalKeys(typeArguments?.params[0]));
        return;
      }
      if (collections.includes(importedName(name))) {
        checkCollection(node, name);
        return;
      }
      if (!storage) {
        return;
      }
      if (!projectOptions.storageContracts) {
        context.report({
          node,
          messageId: "owner",
          data: { name: storage.imported, owner: storage.owner, feature },
        });
      } else if (!storage.imported.endsWith("StorageInterface")) {
        context.report({
          node,
          messageId: "contract",
          data: { name: storage.imported, owner: storage.owner },
        });
      } else if (!pickedKeys(node)) {
        context.report({
          node,
          messageId: "select",
          data: { name: storage.imported },
        });
      }
    };

    return {
      ImportDeclaration(node: ImportDeclaration) {
        for (const specifier of node.specifiers) {
          const imported = specifier.imported?.name;
          if (imported && roots.has(imported) && specifier.local?.name) {
            aliases.set(specifier.local.name, imported);
          }
          const storage = foreignStorage(node.source.value, imported);
          if (storage && specifier.local?.name) {
            foreign.set(specifier.local.name, storage);
          }
        }
      },
      TSTypeReference(node: TypeReference) {
        checkType(node, foreign.get(typeName(node) ?? ""));
      },
      TSImportType(node: ImportType) {
        checkType(
          node,
          foreignStorage(node.source.value, importTypeName(node)),
        );
      },
      TSIndexedAccessType(
        node: AstNode & { objectType?: TypeReference; indexType?: AstNode },
      ) {
        const objectName = typeName(node.objectType);
        const member =
          node.indexType?.type === "TSLiteralType"
            ? node.indexType.literal?.value
            : null;
        const name = `${importedName(objectName ?? "")}.${String(member)}`;
        if (memberCollections.includes(name)) {
          checkCollection(node, `${objectName}["${String(member)}"]`);
        }
      },
    };
  },
};
