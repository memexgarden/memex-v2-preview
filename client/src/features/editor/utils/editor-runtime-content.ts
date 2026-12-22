import type { Content, JSONContent } from "@tiptap/react";
import { generateHTML } from "@tiptap/html";
import type { MemexContentEntityResolver } from "@/features/core/utils/content-entity-resolver";
import { convertEditorContentToRuntime } from "./t3-composer-content";
import type { MemexEditorDependencies, MemexEditorLogicProps } from "../types";
import type { EditorContext } from "./live-editor";
import { normalizeDocForStorage } from "./reference-storage";

/** Gives stored content the references that an editor with these inputs shows. */
export function convertContentForInputs({
  content,
  inputs,
  deps,
  contentEntityResolver,
}: {
  content: JSONContent | JSONContent[];
  inputs: Pick<
    MemexEditorLogicProps,
    "context" | "type" | "referenceResolutionState" | "assetUserId"
  >;
  deps: Pick<MemexEditorDependencies, "globalLogic"> & {
    services: Pick<MemexEditorDependencies["services"], "runtimeConfig">;
  };
  contentEntityResolver: MemexContentEntityResolver;
}): Content {
  return convertEditorContentToRuntime(
    inputs.context,
    content,
    inputs.type ?? "user",
    deps.globalLogic,
    deps.services.runtimeConfig,
    inputs.referenceResolutionState,
    inputs.assetUserId,
    contentEntityResolver,
  );
}

export function readEditorHtml(
  context: Pick<EditorContext, "deps" | "getEditor" | "getInputs">,
  editorRole?: "user" | "assistant",
) {
  const editor = context.getEditor();
  if (!editor) return "";
  const doc = editor.getJSON() || { type: "doc", content: [] };
  const normalized = normalizeDocForStorage(doc);
  const runtime = convertEditorContentToRuntime(
    context.getInputs().context,
    normalized,
    editorRole ?? context.getInputs().type ?? "user",
    context.deps.globalLogic,
    context.deps.services.runtimeConfig,
    "settled",
    undefined,
    context.getInputs().contentEntityResolver,
  ) as JSONContent;
  return generateHTML(runtime, editor.extensionManager.extensions);
}
