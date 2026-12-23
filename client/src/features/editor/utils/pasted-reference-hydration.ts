import {
  Fragment,
  Slice,
  type Node as ProseMirrorNode,
} from "prosemirror-model";
import type { MemexContentEntityResolver } from "@/features/core/utils/content-entity-resolver";
import type { MemexEditorDependencies, MemexEditorLogicProps } from "../types";
import { buildReferenceRuntime } from "./reference-utils";
import { clipboardContainsReferences } from "./t3-composer-content";
import { toStorageReference } from "./reference-storage";

/** Gives pasted references the attributes that this editor shows for them. */
export function hydratePastedReferences({
  slice,
  inputs,
  deps,
  getContentEntityResolver,
}: {
  slice: Slice;
  inputs: Pick<
    MemexEditorLogicProps,
    "type" | "referenceResolutionState" | "assetUserId"
  >;
  deps: {
    globalLogic: MemexEditorDependencies["globalLogic"];
    services: Pick<MemexEditorDependencies["services"], "runtimeConfig">;
  };
  getContentEntityResolver: () => MemexContentEntityResolver;
}): Slice {
  if (!clipboardContainsReferences(slice)) return slice;
  const hydrateFragment = (fragment: Fragment): Fragment => {
    const nodes: ProseMirrorNode[] = [];
    fragment.forEach((node) => {
      if (
        node.type.name === "memex-inline-reference" ||
        node.type.name === "memex-block-reference"
      ) {
        const runtime = buildReferenceRuntime(
          toStorageReference(node.attrs),
          inputs.type ?? "user",
          deps.globalLogic,
          deps.services.runtimeConfig,
          inputs.referenceResolutionState,
          inputs.assetUserId,
          getContentEntityResolver(),
        );
        nodes.push(
          node.type.create(
            {
              ...node.attrs,
              ...runtime.attrs,
              renderType: node.isInline ? "small" : "big",
            },
            node.content,
            node.marks,
          ),
        );
        return;
      }
      nodes.push(node.isLeaf ? node : node.copy(hydrateFragment(node.content)));
    });
    return Fragment.fromArray(nodes);
  };
  return new Slice(
    hydrateFragment(slice.content),
    slice.openStart,
    slice.openEnd,
  );
}
