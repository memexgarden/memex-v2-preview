/**
 * A dialog of a product page is the responsive dialog. The stock coss dialog
 * looks like a bottom sheet on a phone, with no handle and no swipe, and the
 * stock drawer is a sheet on a wide screen too.
 */
import path from "node:path";
import { describeFile, importVisitors, resolveImport } from "./paths.ts";
import type {
  AstNode,
  CallExpression,
  ExportNamedDeclaration,
  ImportDeclaration,
  Node,
  Rule,
  Specifier,
} from "./plugin-types.ts";
import { projectOptions } from "./project-options.ts";

const DOC = "See docs/agents/ui-components.md.";
const TEMPLATE_DIALOG =
  "@/features/core/ui/registry/responsive-dialog/responsive-dialog";
const SHARED_PARTS =
  /^features\/(?:core\/ui\/(?:coss|registry|project-registry|components)|component-library)\//;
const RAW_DRAWER_PARTS = ["Drawer", "DrawerPopup"];

const nameOf = (name: Specifier["local"]) => name?.name ?? name?.value;

export const responsiveDialog: Rule = {
  meta: {
    type: "problem",
    docs: {
      description: "A product page uses the responsive dialog.",
    },
    schema: [],
    messages: {
      raw:
        "Import the dialog from '{{replacement}}', not {{part}}. It has the same part names, and on a phone it is a bottom sheet. " +
        DOC,
      unused:
        "`rawDialogs` of lint.project.json lists {{file}}, which needs no exception. Remove the entry.",
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    const file = describeFile(filename);
    if (!file?.workspace.endsWith("/client")) {
      return {};
    }
    const listedAs = `client/src/${file.inSrc}`;
    const isListed = projectOptions.rawDialogs.some(
      (entry) => entry.file === listedAs,
    );
    const isProduct =
      !file.isTestFile &&
      !file.inSrc.split("/").includes("tests") &&
      !SHARED_PARTS.test(file.inSrc);
    if (!isProduct && !isListed) {
      return {};
    }

    const coss = path.join(file.workspace, "src/features/core/ui/coss");
    let hasRawPart = false;
    const report = (node: Node, part: string) => {
      hasRawPart ||= isProduct;
      if (isProduct && !isListed) {
        context.report({
          node,
          messageId: "raw",
          data: {
            part,
            replacement: projectOptions.responsiveDialog ?? TEMPLATE_DIALOG,
          },
        });
      }
    };
    /** `names` is null when the code can reach each part of the file. */
    const check = (
      node: Node,
      source: string,
      names: (string | undefined)[] | null,
    ) => {
      const target = resolveImport(filename, source)?.replace(
        /\.[cm]?[jt]sx?$/,
        "",
      );
      if (target === path.join(coss, "dialog")) {
        report(node, "the stock coss dialog");
      } else if (target === path.join(coss, "drawer")) {
        const raw = names?.filter((name) =>
          RAW_DRAWER_PARTS.includes(name ?? ""),
        ) ?? ["each part"];
        if (raw.length > 0) {
          report(node, `${raw.join(" and ")} of the stock coss drawer`);
        }
      }
    };

    return {
      ...importVisitors((node, source) => check(node, source, null)),
      ImportDeclaration(node: ImportDeclaration) {
        const isNamespace = node.specifiers.some(
          (specifier) => specifier.type === "ImportNamespaceSpecifier",
        );
        check(
          node,
          node.source.value,
          isNamespace
            ? null
            : node.specifiers.map((specifier) => nameOf(specifier.imported)),
        );
      },
      ExportNamedDeclaration(node: ExportNamedDeclaration) {
        if (node.source) {
          check(
            node,
            node.source.value,
            node.specifiers.map((specifier) => nameOf(specifier.local)),
          );
        }
      },
      TSImportType(node: AstNode & { source?: AstNode }) {
        if (typeof node.source?.value === "string") {
          check(node, node.source.value, null);
        }
      },
      CallExpression(node: CallExpression) {
        const source = node.arguments[0]?.value;
        if (node.callee.name === "require" && typeof source === "string") {
          check(node, source, null);
        }
      },
      "Program:exit"(node: Node) {
        if (isListed && !hasRawPart) {
          context.report({
            node,
            messageId: "unused",
            data: { file: listedAs },
          });
        }
      },
    };
  },
};
