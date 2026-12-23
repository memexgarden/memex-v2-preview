import { Effect } from "effect";
import type { BrowserFileServiceInterface } from "@/features/ui-environment/services/types";

export interface BrowserFileServiceDeps {
  document: Document;
  createFileReader: () => FileReader;
  createObjectUrl: (blob: Blob) => string;
  revokeObjectUrl: (objectUrl: string) => void;
}

export class BrowserFileService implements BrowserFileServiceInterface {
  constructor(private readonly deps: BrowserFileServiceDeps) {}

  readBlobAsText(
    blob: Blob,
    signal?: AbortSignal,
  ): Effect.Effect<string, unknown> {
    return this.read(signal, (reader) => reader.readAsText(blob));
  }

  readBlobAsDataUrl(
    blob: Blob,
    signal?: AbortSignal,
  ): Effect.Effect<string, unknown> {
    return this.read(signal, (reader) => reader.readAsDataURL(blob));
  }

  private read(
    signal: AbortSignal | undefined,
    start: (reader: FileReader) => void,
  ): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (signal?.aborted) return yield* Effect.fail(signal.reason);
      const reader = yield* Effect.try({
        try: () => this.deps.createFileReader(),
        catch: (error) => error,
      });
      let pending = true;
      let cancel: () => void;
      return yield* Effect.callback<string, unknown>((resume) => {
        cancel = () => resume(Effect.fail(signal?.reason));
        reader.onload = () => {
          pending = false;
          resume(Effect.succeed(reader.result?.toString() ?? ""));
        };
        reader.onerror = () => {
          pending = false;
          resume(Effect.fail(reader.error));
        };
        reader.onabort = () => {
          pending = false;
          resume(
            Effect.fail(
              new DOMException("File read was aborted.", "AbortError"),
            ),
          );
        };
        signal?.addEventListener("abort", cancel, { once: true });
        try {
          start(reader);
        } catch (error) {
          pending = false;
          resume(Effect.fail(error));
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            signal?.removeEventListener("abort", cancel);
            reader.onload = reader.onerror = reader.onabort = null;
            if (pending) reader.abort();
          }),
        ),
      );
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
