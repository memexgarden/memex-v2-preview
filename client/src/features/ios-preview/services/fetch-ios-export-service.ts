import { Effect } from "effect";
import type {
  IosExportServiceInterface,
  IosPreviewExportedFile,
} from "@/features/ios-preview/types";

interface IosPreviewExportResponse {
  success: boolean;
  files: IosPreviewExportedFile[];
  error?: string;
}

export class FetchIosExportService implements IosExportServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  requestExport(params: {
    endpoint: string;
    previewUrl: string;
    timeoutMs: number;
  }): Effect.Effect<IosPreviewExportedFile[], unknown> {
    const { fetch } = this.deps;
    return Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: (signal) =>
          fetch(params.endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              source: "ios-preview-ui",
              previewUrl: params.previewUrl,
            }),
            signal,
          }),
        catch: (error) => error,
      });
      const payload = (yield* Effect.tryPromise(() => response.json()).pipe(
        Effect.catch(() => Effect.succeed(null)),
      )) as IosPreviewExportResponse | null;
      if (!response.ok || !payload?.success) {
        return yield* Effect.fail(
          new Error(
            payload?.error ??
              "Export failed. Run pnpm run dev:ios-export-bridge and start Chrome with --remote-debugging-port=9222.",
          ),
        );
      }
      return payload.files;
    }).pipe(
      // The bridge can also stop in the middle of its answer.
      Effect.timeoutOrElse({
        duration: params.timeoutMs,
        orElse: () =>
          Effect.fail(new Error("Export timed out after 4 minutes.")),
      }),
    );
  }
}
