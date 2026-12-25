import { Effect } from "effect";
import { getFaviconAssetPathForHost } from "@app/common/features/core/utils/content/favicon-asset-path";

export class FaviconStorage {
  constructor(
    private readonly deps: {
      uploadObject: (params: {
        bucket: "images";
        path: string;
        body: Uint8Array;
        contentType: string;
        upsert: true;
      }) => Promise<{ error: Error | null }>;
    },
  ) {}

  saveFavicon(
    domain: string,
    data: {
      favicon_url: string;
      mimeType: string;
      data: Uint8Array;
    },
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const assetPath = getFaviconAssetPathForHost(domain);
      if (!assetPath) {
        return yield* Effect.fail(
          new Error(`Invalid favicon domain: ${domain}`),
        );
      }

      const { error } = yield* Effect.tryPromise({
        try: () =>
          this.deps.uploadObject({
            bucket: "images",
            path: assetPath,
            body: data.data,
            contentType: data.mimeType,
            upsert: true,
          }),
        catch: (cause) => cause,
      });
      if (error) return yield* Effect.fail(error);
    });
  }
}
