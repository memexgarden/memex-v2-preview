import type { BrowserFileServiceInterface } from "@/features/ui-environment/services/types";

export interface BrowserFileServiceDeps {
  document: Document;
  createFileReader: () => FileReader;
  createObjectUrl: (blob: Blob) => string;
  revokeObjectUrl: (objectUrl: string) => void;
}

export class BrowserFileService implements BrowserFileServiceInterface {
  constructor(private readonly deps: BrowserFileServiceDeps) {}

  readBlobAsText(blob: Blob, signal?: AbortSignal): Promise<string> {
    return this.read(signal, (reader) => reader.readAsText(blob));
  }

  readBlobAsDataUrl(blob: Blob, signal?: AbortSignal): Promise<string> {
    return this.read(signal, (reader) => reader.readAsDataURL(blob));
  }

  private read(
    signal: AbortSignal | undefined,
    start: (reader: FileReader) => void,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const reader = this.deps.createFileReader();
      const cleanup = () => {
        signal?.removeEventListener("abort", cancel);
        reader.onload = reader.onerror = reader.onabort = null;
      };
      const cancel = () => {
        cleanup();
        reader.abort();
        reject(signal?.reason);
      };
      reader.onload = () => {
        cleanup();
        resolve(reader.result?.toString() ?? "");
      };
      reader.onerror = () => {
        cleanup();
        reject(reader.error);
      };
      reader.onabort = () => {
        cleanup();
        reject(new DOMException("File read was aborted.", "AbortError"));
      };
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        start(reader);
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }

  createObjectUrl(blob: Blob): string {
    return this.deps.createObjectUrl(blob);
  }

  revokeObjectUrl(objectUrl: string): void {
    this.deps.revokeObjectUrl(objectUrl);
  }

  triggerDownload(params: {
    objectUrl: string;
    filename: string;
    hidden?: boolean;
    detached?: boolean;
  }): void {
    const link = this.deps.document.createElement("a");
    if (!params.detached) {
      link.dataset.testid = "browser-file-download-link";
    }
    link.href = params.objectUrl;
    link.download = params.filename;
    if (params.detached) {
      link.click();
      return;
    }

    if (params.hidden) {
      link.style.visibility = "hidden";
    }

    this.deps.document.body.appendChild(link);
    link.click();
    link.remove();
  }
}
