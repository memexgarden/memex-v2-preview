import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  PdfDocumentRendererServiceInterface,
  PdfRenderedDocument,
  PdfRenderingSession,
} from "../types";
import { PdfRendererProcessHandle } from "../utils/pdf-renderer-process-handle";

export class PdfDocumentRendererService implements PdfDocumentRendererServiceInterface {
  constructor(
    private readonly config: {
      childProcessEntryPath: string;
      logger: LoggerServiceInterface;
    },
  ) {}

  createSession(): PdfRenderingSession {
    return new PdfRendererProcessHandle(this.config);
  }

  async openDocument(
    sourceBytes: Uint8Array,
    session?: PdfRenderingSession,
  ): Promise<PdfRenderedDocument> {
    if (session) return session.openDocument(sourceBytes);
    const ownedSession = this.createSession();
    try {
      const document = await ownedSession.openDocument(sourceBytes);
      document.destroy = () => ownedSession.destroy();
      return document;
    } catch (error) {
      await ownedSession.destroy();
      throw error;
    }
  }
}
