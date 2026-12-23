import type { Editor } from "@tiptap/react";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { SearchChunkContext } from "@app/common/features/cloud-functions/services/types";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import {
  getContentEntityIdentityIds,
  resolveContentEntityByAnyId,
  resolveCurrentContentEntity,
} from "@/features/core/utils/content-entity-cache";
import { buildReferenceRuntime } from "./reference-utils";
import { inlineChipInsertion } from "./t3-composer-content";
import { markAsClipboardEdit } from "./t3-composer-undo-grouping";
import type { MemexReferenceStorageAttrs } from "./reference-storage";
import type { EditorSelectionRange } from "./editor-selection";
import {
  captureCurrentSelection,
  type EditorContext,
  getCurrentLiveEditor,
  isCurrentLiveEditor,
  resolveInsertionTarget,
  runProgrammaticEditorMutation,
} from "./live-editor";

export type InsertReferenceOptions = {
  rangeToDelete?: EditorSelectionRange;
  insertionTarget?: EditorSelectionRange;
  insertWithNewParagraph?: boolean;
};

function findReferenceNodePosition(params: {
  editor: Editor;
  attrs: MemexReferenceStorageAttrs;
  referenceNodeType: string;
  minPos?: number;
}): { node: ProseMirrorNode; pos: number } | null {
  const { editor, attrs, referenceNodeType, minPos = 0 } = params;
  let referencePosition: { node: ProseMirrorNode; pos: number } | null = null;

  editor.state.doc.descendants((node, pos) => {
    if (referencePosition != null) {
      return false;
    }

    if (
      pos < minPos ||
      node.type.name !== referenceNodeType ||
      node.attrs.contentId !== attrs.contentId ||
      node.attrs.tagId !== (attrs.tagId ?? null)
    ) {
      return true;
    }

    referencePosition = { node, pos };
    return false;
  });

  return referencePosition;
}

function isCurrentNoteSourceReference(
  context: Pick<EditorContext, "deps" | "getInputs">,
  contentId: string | undefined,
) {
  if (contentId == null) return false;
  const contentState = context.deps.globalLogic.state;
  const sourceId =
    context.getInputs().currentContentEntityId ??
    contentState.currentContentEntity;
  if (typeof sourceId !== "string") return false;
  const sourceEntity = resolveContentEntityByAnyId(contentState, sourceId);
  return getContentEntityIdentityIds(sourceEntity, sourceId).has(contentId);
}

export async function insertReferenceContent(
  context: Pick<
    EditorContext,
    | "deps"
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
  >,
  attrs: MemexReferenceStorageAttrs,
  editorRole: "user" | "assistant",
  options?: InsertReferenceOptions,
) {
  const editor = getCurrentLiveEditor(context);
  if (!editor) {
    return;
  }

  const {
    rangeToDelete,
    insertionTarget,
    insertWithNewParagraph = false,
  } = options ?? {};

  try {
    return runProgrammaticEditorMutation(context, editor, () => {
      if (!isCurrentLiveEditor(context, editor)) {
        return;
      }

      const runtime = buildReferenceRuntime(
        attrs,
        editorRole,
        context.deps.globalLogic,
        context.deps.services.runtimeConfig,
        "settled",
        undefined,
        context.getInputs().contentEntityResolver,
      );
      const resolvedInsertionTarget = resolveInsertionTarget(
        context,
        editor,
        rangeToDelete ?? insertionTarget,
      );
      if (!isCurrentLiveEditor(context, editor)) {
        return;
      }

      const referenceId = runtime.attrs.contentId;
      const isVideoTimestamp =
        runtime.referenceType === "youtube-range-selector" &&
        runtime.attrs.endTime == null;
      const useInlineReference =
        context.getInputs().context === "agent-chat" ||
        (context.getInputs().context === "notes" &&
          (isVideoTimestamp ||
            ((runtime.referenceType === "page" ||
              runtime.referenceType === "view" ||
              runtime.referenceType === "chat-thread" ||
              runtime.referenceType === "chat-message") &&
              !isCurrentNoteSourceReference(
                context,
                typeof referenceId === "string" ? referenceId : attrs.contentId,
              ))));
      const referenceNodeType = useInlineReference
        ? "memex-inline-reference"
        : runtime.nodeName;
      const referenceNode = {
        type: referenceNodeType,
        attrs: {
          ...runtime.attrs,
          renderType:
            referenceNodeType === "memex-inline-reference"
              ? "small"
              : runtime.renderType,
          referenceType: runtime.referenceType,
        },
      };

      if (referenceNodeType === "memex-inline-reference") {
        const insertion = inlineChipInsertion(
          editor.state.doc,
          resolvedInsertionTarget,
          [referenceNode],
        );
        const chain = editor
          .chain()
          .focus(false, { scrollIntoView: false })
          .command(({ tr }) => {
            markAsClipboardEdit(tr, "paste");
            return true;
          })
          .insertContentAt(insertion.range, insertion.content);
        if (!isCurrentLiveEditor(context, editor)) {
          return;
        }
        chain.run();
      } else {
        const chain = editor
          .chain()
          .focus(false, { scrollIntoView: false })
          .insertContentAt(resolvedInsertionTarget, referenceNode);
        if (!isCurrentLiveEditor(context, editor)) {
          return;
        }
        chain.run();

        if (insertWithNewParagraph) {
          if (!isCurrentLiveEditor(context, editor)) {
            return;
          }
          const referencePosition = findReferenceNodePosition({
            editor,
            attrs,
            referenceNodeType: runtime.nodeName,
            minPos: resolvedInsertionTarget.from,
          });

          if (referencePosition) {
            const afterReferencePos =
              referencePosition.pos + referencePosition.node.nodeSize;
            const trailingNode =
              editor.state.doc.resolve(afterReferencePos).nodeAfter;
            const needsTrailingParagraph =
              trailingNode?.type.name !== "paragraph" ||
              trailingNode.childCount > 0;

            if (needsTrailingParagraph) {
              if (!isCurrentLiveEditor(context, editor)) {
                return;
              }
              editor.commands.insertContentAt(afterReferencePos, {
                type: "paragraph",
              });
            }

            if (!isCurrentLiveEditor(context, editor)) {
              return;
            }
            editor.commands.setTextSelection(afterReferencePos + 1);
          }
          const focusChain = editor
            .chain()
            .focus(false, { scrollIntoView: false })
            .scrollIntoView();
          if (!isCurrentLiveEditor(context, editor)) {
            return;
          }
          focusChain.run();
        }
      }
      if (!isCurrentLiveEditor(context, editor)) {
        return;
      }
      editor.commands.focus(false, { scrollIntoView: false });
      captureCurrentSelection(context, editor);
      if (!isCurrentLiveEditor(context, editor)) {
        return;
      }
      editor.commands.scrollIntoView();
    });
  } catch (error) {
    context.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Memex editor reference insertion failed",
        errorClass: "red",
      },
    });
    emitErrorToContentScript({
      logger: context.deps.services.logger,
      events: context.getInputs().events,
      message: "Could not insert the reference. Please try again.",
      errorCategory: "red",
    });
  }
}

export type InsertMentionParams = {
  entity: ContentEntity & {
    searchChunkContext?: SearchChunkContext;
  };
  editorRole: "user" | "assistant";
  rangeToDelete?: { from: number; to: number };
  insertWithNewParagraph?: boolean;
};

export async function insertMentionFromEntity(
  context: Pick<
    EditorContext,
    | "deps"
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
  >,
  params: InsertMentionParams,
) {
  const { entity, editorRole, rangeToDelete, insertWithNewParagraph } = params;

  const attrs: MemexReferenceStorageAttrs = {
    contentId: entity.id,
    searchChunkContext: entity.searchChunkContext
      ? JSON.stringify(entity.searchChunkContext)
      : undefined,
  };

  await insertReferenceContent(context, attrs, editorRole, {
    rangeToDelete,
    insertWithNewParagraph,
  });
}

export type InsertTagParams = {
  tag: TagEntity;
  editorRole: "user" | "assistant";
  rangeToDelete?: { from: number; to: number };
  insertWithNewParagraph?: boolean;
};

export async function insertTagReference(
  context: Pick<
    EditorContext,
    | "deps"
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
  >,
  params: InsertTagParams,
) {
  const { tag, editorRole, rangeToDelete, insertWithNewParagraph } = params;
  const currentContentEntity = resolveCurrentContentEntity(
    context.deps.globalLogic.state,
  );

  if (!currentContentEntity?.id) {
    return;
  }

  const attrs: MemexReferenceStorageAttrs = {
    contentId: currentContentEntity.id,
    tagId: tag.id,
  };

  await insertReferenceContent(context, attrs, editorRole, {
    rangeToDelete,
    insertWithNewParagraph,
  });
}
