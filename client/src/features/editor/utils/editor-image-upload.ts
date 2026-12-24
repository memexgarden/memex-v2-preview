import { Effect } from "effect";
import type { Editor, JSONContent } from "@tiptap/react";
import { TextSelection } from "prosemirror-state";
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

type ImageUploadContext = Pick<
  EditorContext,
  "deps" | "getEditor" | "getInputs" | "registerCleanup"
>;

function reportImageInsertFailure(
  context: Pick<EditorContext, "deps" | "getInputs">,
  failure: { error: unknown; context: string; message: string },
): void {
  context.deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error: failure.error,
    options: { context: failure.context, errorClass: "red" },
  });
  emitErrorToContentScript({
    logger: context.deps.services.logger,
    events: context.getInputs().events,
    message: failure.message,
    errorCategory: "red",
  });
}

function publicImageUrl(
  context: Pick<EditorContext, "deps">,
  { userId, imageId }: { userId: string | undefined; imageId: string },
): string | null {
  return userId
    ? getPublicImageUrl(
        { userId, imageId },
        context.deps.services.runtimeConfig,
      )
    : null;
}

/** uploadImage reports its own failure. */
function uploadImageFile(
  context: Pick<EditorContext, "deps">,
  imageId: string,
  { file, originalUrl }: InsertImageParams,
): Effect.Effect<boolean> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: () =>
          context.deps.globalLogic.uploadImage({
            imageId,
            file,
            description: "",
            originalUrl,
            isReference: true,
          }),
        catch: (error) => error,
      });
      return true;
    }).pipe(Effect.catch(() => Effect.succeed(false))),
  );
}

function insertImageNode(
  editor: Editor,
  node: JSONContent,
  insertAt: number | undefined,
): void {
  const chain = editor.chain().focus();
  (typeof insertAt === "number"
    ? chain.insertContentAt(insertAt, node)
    : chain.insertContent(node)
  )
    .command(({ tr, dispatch }) => {
      if (dispatch) {
        const $pos = tr.doc.resolve(tr.selection.to);
        tr.setSelection(TextSelection.near($pos, 1));
      }
      return true;
    })
    .run();
}

function showLocalImage(
  context: ImageUploadContext,
  {
    editor,
    imageId,
    insertion,
    params,
  }: {
    editor: Editor;
    imageId: string;
    insertion: ReturnType<typeof captureComposerAttachmentInsertion> | null;
    params: InsertImageParams;
  },
): (() => void) | null {
  const { browserFile } = context.deps.services;
  const localObjectUrl = browserFile.createObjectUrl(params.file);
  const releaseObjectUrl = context.registerCleanup(() =>
    browserFile.revokeObjectUrl(localObjectUrl),
  );
  const node = {
    type: insertion ? "memex-inline-reference" : "memex-block-reference",
    attrs: {
      contentId: imageId,
      referenceType: "image",
      renderType: insertion ? "small" : "big",
      imageUrl: localObjectUrl,
      comment: "",
    },
  };
  if (!insertion) {
    insertImageNode(editor, node, params.insertAt);
    return releaseObjectUrl;
  }
  if (insertion.insert([node])) return releaseObjectUrl;
  releaseObjectUrl();
  return null;
}

/**
 * Rule W: the image that the user inserts uploads also after the editor
 * closes. An editor that is destroyed before the content ID arrives gets no
 * image and no upload.
 */
function insertAndUploadImageEffect(
  context: ImageUploadContext,
  params: InsertImageParams,
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const editor = context.getEditor();
      if (!editor || !context.deps.bgModules) {
        return;
      }

      const insertion =
        context.getInputs().context === "agent-chat"
          ? captureComposerAttachmentInsertion(
              editor,
              params.insertAt == null
                ? editor.state.selection
                : { from: params.insertAt, to: params.insertAt },
            )
          : null;

      const imageId = yield* Effect.tryPromise({
        try: () => context.deps.bgModules.pageInteractions.generateContentId(),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            reportImageInsertFailure(context, {
              error,
              context: "Memex editor image reference creation failed",
              message: "Could not insert the image. Please try again.",
            });
            return null;
          }),
        ),
      );
      if (imageId == null || !isCurrentLiveEditor(context, editor)) {
        insertion?.dispose();
        return;
      }

      const releaseObjectUrl = showLocalImage(context, {
        editor,
        imageId,
        insertion,
        params,
      });
      if (!releaseObjectUrl) {
        reportImageInsertFailure(context, {
          error: new Error(
            "The image insertion selection is no longer available",
          ),
          context: "Memex editor image reference insertion failed",
          message:
            "Could not insert the image at the original cursor position.",
        });
        return;
      }

      // The account can change during the upload. The image keeps its owner.
      const userId = context.deps.globalLogic.state.user?.id;
      const isUploaded = yield* uploadImageFile(context, imageId, params);
      if (!isCurrentLiveEditor(context, editor)) {
        return;
      }
      updateReferenceNodeAttrs(
        context,
        imageId,
        isUploaded
          ? {
              imageUrl: publicImageUrl(context, { userId, imageId }),
              referenceType: "image",
              renderType: "big",
            }
          : { imageUrl: null, comment: "Upload failed" },
      );
      releaseObjectUrl();
    }),
  );
}

export function insertAndUploadImage(
  context: ImageUploadContext,
  params: InsertImageParams,
): Promise<void> {
  return Effect.runPromise(insertAndUploadImageEffect(context, params));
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
