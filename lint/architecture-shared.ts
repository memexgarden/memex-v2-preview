// Helpers that the architecture rule modules share.
import { describeFile, isListed, resolveImport } from "./paths.ts";
import type { FileDescription } from "./paths.ts";
import type {
  ArchitectureOptions,
  AstNode,
  Node,
  RuleContext,
} from "./plugin-types.ts";
import { projectOptions } from "./project-options.ts";

export const DOC = "See docs/agents/code-architecture.md";

export function currentFile(context: RuleContext): FileDescription | null {
  return describeFile(context.filename ?? context.getFilename());
}

export function importedFile(
  context: RuleContext,
  source: string,
): FileDescription | null {
  const target = resolveImport(
    context.filename ?? context.getFilename(),
    source,
  );
  return target ? describeFile(target) : null;
}

export function isCompositionFile(
  file: FileDescription,
  options: ArchitectureOptions,
): boolean {
  return isListed(file, [
    ...(options.compositionFiles ?? []),
    ...projectOptions.compositionFiles,
  ]);
}

export const startOf = (node: Node | undefined) =>
  node?.range?.[0] ?? node?.start;

/** The string keys of `"a"` or `"a" | "b"`, as in the second argument of a `Pick`. */
export function literalKeys(type: AstNode | undefined): unknown[] {
  if (type?.type === "TSLiteralType") {
    return [type.literal?.value];
  }
  if (type?.type === "TSUnionType") {
    return (type.types ?? []).flatMap(literalKeys);
  }
  return [];
}
