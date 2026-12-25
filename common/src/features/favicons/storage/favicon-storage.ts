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

  async saveFavicon(
    domain: string,
    data: {
      favicon_url: string;
      mimeType: string;
      data: Uint8Array;
    },
  ): Promise<void> {
    const assetPath = getFaviconAssetPathForHost(domain);
    if (!assetPath) {
      throw new Error(`Invalid favicon domain: ${domain}`);
    }

    const { error } = await this.deps.uploadObject({
      bucket: "images",
      path: assetPath,
      body: data.data,
      contentType: data.mimeType,
      upsert: true,
    });
    if (error) throw error;
  }
}
