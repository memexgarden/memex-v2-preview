import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  generateUUID,
  type ContentEntity,
  type SaveContentInput,
} from "../utils/save-content-entity-shared";
import { isManualPdfViewerSelector } from "../utils/is-manual-pdf-viewer-selector";
import { decodePdfBase64 } from "../utils/decode-pdf-base64";
import { normalizePdfSourceFileName } from "../utils/normalize-pdf-source-file-name";

type PdfSaveLogicDeps = {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "pageInteractions" | "pageInteractionObjects"
  >;
  sourceStorageBucket: string;
};

export class PdfSaveLogic extends Logic<
  PdfSaveLogicDeps,
  Record<string, never>
> {
  constructor(deps: PdfSaveLogicDeps) {
    super({ deps, initialState: {} });
  }

  async normalizeSelectorExternalId(
    entity: Partial<ContentEntity>,
  ): Promise<Partial<ContentEntity>> {
    if (!isManualPdfViewerSelector(entity)) {
      return entity;
    }

    const targetRow =
      await this.deps.storage.pageInteractions.getContentEntityIdentity(
        entity.target_id,
      );

    if (targetRow?.type !== "pdf") {
      return entity;
    }

    return {
      ...entity,
      external_id: targetRow.id,
    };
  }

  async uploadInlineSource(params: {
    userId: string;
    pdfSource?: SaveContentInput["pdfSource"];
  }): Promise<SaveContentInput["pdfSourceStorage"] | undefined> {
    if (!params.pdfSource) {
      return undefined;
    }

    const pdfBytes = decodePdfBase64(params.pdfSource.pdfBase64);
    if (pdfBytes.byteLength === 0) {
      throw new Error("Decoded PDF bytes are empty");
    }

    const sourceFileName =
      normalizePdfSourceFileName(params.pdfSource.sourceFileName) ??
      "source.pdf";
    const temporaryUploadId = generateUUID();
    const storagePath = `pending/${params.userId}/${temporaryUploadId}/${sourceFileName}`;
    const sourceStorageBucket = this.deps.sourceStorageBucket;
    await this.deps.storage.pageInteractionObjects.uploadStorageObject({
      bucket: sourceStorageBucket,
      path: storagePath,
      body: pdfBytes,
      contentType: "application/pdf",
      upsert: true,
    });

    return {
      storagePath,
      sourceFileName,
      temporaryUploadId,
    };
  }
}
