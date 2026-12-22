import type { RemoteMediaServiceInterface, RemotePdfSource } from "./types";
import { RemoteMediaHttpError } from "../utils/remote-media-http-error";

export interface RemoteMediaServiceDeps {
  fetch: typeof fetch;
  functionsUrl: string;
}

const FETCH_PDF_PROXY_FUNCTION_NAME = "fetch-pdf-proxy";

export class RemoteMediaService implements RemoteMediaServiceInterface {
  constructor(private readonly deps: RemoteMediaServiceDeps) {}

  async fetchPdfSource(sourceUrl: string): Promise<RemotePdfSource> {
    const baseFunctionsUrl = this.deps.functionsUrl.replace(/\/$/, "");
    const proxyUrl = new URL(
      `${baseFunctionsUrl}/${FETCH_PDF_PROXY_FUNCTION_NAME}`,
    );
    proxyUrl.searchParams.set("url", sourceUrl);

    const response = await this.deps.fetch(proxyUrl.toString());
    if (!response.ok) {
      throw new RemoteMediaHttpError(
        "pdf",
        response.status,
        response.statusText,
      );
    }

    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      resolvedSourceUrl:
        response.headers.get("x-pdf-proxy-source-url")?.trim() || sourceUrl,
      contentDisposition:
        response.headers.get("Content-Disposition") ??
        response.headers.get("content-disposition"),
    };
  }
}
