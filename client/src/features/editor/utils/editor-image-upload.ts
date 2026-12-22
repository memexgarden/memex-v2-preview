import { TextSelection } from "prosemirror-state";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import { captureComposerAttachmentInsertion } from "./t3-composer-attachment-insertion";
import { type EditorContext, isCurrentLiveEditor } from "./live-editor";

export type InsertImageParams = {
  file: File;
  insertAt?: number;
  originalUrl?: string;
};

export function updateReferenceNodeAttrs(
  context: Pick<EditorContext, "getEditor">,
  contentId: string,
  updates: Record<string, unknown>,
) {
  const editor = context.getEditor();
  if (!editor) {
    return;
  }
  editor.commands.command(({ tr, state, dispatch }) => {
    let didUpdate = false;
    state.doc.descendants((node, pos) => {
      const nodeType = node.type.name;
      if (
        (nodeType === "memex-block-reference" ||
          nodeType === "memex-inline-reference") &&
        node.attrs?.contentId === contentId
      ) {
        tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          ...updates,
        });
        didUpdate = true;
        return false;
      }
      return true;
    });
    if (didUpdate && dispatch) {
      dispatch(tr);
    }
    return didUpdate;
  });
}

export async function insertAndUploadImage(
  context: Pick<
    EditorContext,
    "deps" | "getEditor" | "getInputs" | "registerCleanup"
  >,
  params: InsertImageParams,
) {
  const editor = context.getEditor();
  if (!editor || !context.deps.bgModules) {
    return;
  }

  const isChatComposer = context.getInputs().context === "agent-chat";
  const insertion = isChatComposer
    ? captureComposerAttachmentInsertion(
        editor,
        params.insertAt == null
          ? editor.state.selection
          : { from: params.insertAt, to: params.insertAt },
      )
    : null;

  let imageId: ContentEntity["id"];
  try {
    imageId = await context.deps.bgModules.pageInteractions.generateContentId();
  } catch (error) {
    insertion?.dispose();
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failed image insert of the user is reported also when the editor closed
    context.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Memex editor image reference creation failed",
        errorClass: "red",
      },
    });
    emitErrorToContentScript({
      logger: context.deps.services.logger,
      events: context.getInputs().events,
      message: "Could not insert the image. Please try again.",
      errorCategory: "red",
    });
    return;
  }

  if (!isCurrentLiveEditor(context, editor)) {
    insertion?.dispose();
    return;
  }

  // oxlint-disable-next-line architecture/logic-signal -- Rule W: the upload continues after the Logic cleanup while the editor is alive; an editor destroyed before the content ID arrives loses it (memex-ugk6)
  const localObjectUrl = context.deps.services.browserFile.createObjectUrl(
    params.file,
  );
  const releaseObjectUrl = context.registerCleanup(() =>
    context.deps.services.browserFile.revokeObjectUrl(localObjectUrl),
  );

  const imageReferenceNode = {
    type: isChatComposer ? "memex-inline-reference" : "memex-block-reference",
    attrs: {
      contentId: imageId,
      referenceType: "image",
      renderType: isChatComposer ? "small" : "big",
      imageUrl: localObjectUrl,
      comment: "",
    },
  };

  if (insertion) {
    if (!insertion.insert([imageReferenceNode])) {
      releaseObjectUrl();
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failed image insert of the user is reported also when the editor closed
      context.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error: new Error(
          "The image insertion selection is no longer available",
        ),
        options: {
          context: "Memex editor image reference insertion failed",
          errorClass: "red",
        },
      });
      emitErrorToContentScript({
        logger: context.deps.services.logger,
        events: context.getInputs().events,
        message: "Could not insert the image at the original cursor position.",
        errorCategory: "red",
      });
      return;
    }
  } else if (typeof params.insertAt === "number") {
    editor
      .chain()
      .focus()
      .insertContentAt(params.insertAt, imageReferenceNode)
      .command(({ tr, dispatch }) => {
        if (dispatch) {
          const $pos = tr.doc.resolve(tr.selection.to);
          tr.setSelection(TextSelection.near($pos, 1));
        }
        return true;
      })
      .run();
  } else {
    editor
      .chain()
      .focus()
      .insertContent(imageReferenceNode)
      .command(({ tr, dispatch }) => {
        if (dispatch) {
          const $pos = tr.doc.resolve(tr.selection.to);
          tr.setSelection(TextSelection.near($pos, 1));
        }
        return true;
      })
      .run();
  }

  try {
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the upload of an inserted image finishes after the editor closes
    await context.deps.globalLogic.uploadImage({
      imageId,
      file: params.file,
      description: "",
      originalUrl: params.originalUrl,
      isReference: true,
    });

    if (!isCurrentLiveEditor(context, editor)) {
      return;
    }

    const userId = context.deps.globalLogic.state.user?.id;
    updateReferenceNodeAttrs(context, imageId, {
      imageUrl: userId
        ? getPublicImageUrl(
            { userId, imageId },
            context.deps.services.runtimeConfig,
          )
        : null,
      referenceType: "image",
      renderType: "big",
    });
    releaseObjectUrl();
  } catch (error) {
    if (!isCurrentLiveEditor(context, editor)) {
      return;
    }
    updateReferenceNodeAttrs(context, imageId, {
      imageUrl: null,
      comment: "Upload failed",
    });
    releaseObjectUrl();
  }
}

export async function insertImageFromBase64(
  context: Pick<
    EditorContext,
    "deps" | "getEditor" | "getInputs" | "registerCleanup"
  >,
  imageBase64: string,
) {
  const editor = context.getEditor();
  if (!editor) return;

  const dataUrl = imageBase64;
  const matches = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!matches) {
    return;
  }

  const mimeType = matches[1];
  const base64Data = matches[2];

  const binary = atob(base64Data);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const file = new File([blob], `screenshot-${Date.now()}.jpg`, {
    type: mimeType,
  });

  editor.chain().focus().run();
  const currentPos = editor.state.selection.anchor;
  await insertAndUploadImage(context, {
    file,
    insertAt: currentPos,
  });
}
