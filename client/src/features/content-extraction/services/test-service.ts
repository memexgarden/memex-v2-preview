import type { PageContent } from "@/features/page-interactions/types";
import type { PageEntity } from "@app/common/features/page-interactions/types";
import type { ContentExtractionServiceInterface } from "./types";
import type { FetchImageResult } from "@/features/image-support/logic/types";

function buildDefaultPageMetadata(): Omit<
  PageEntity,
  "id" | "type" | "user_id" | "tag_ids" | "html" | "full_text"
> {
  const now = Date.now();
  return {
    url: "https://memex.garden/test-page",
    normalized_url: "memex.garden/test-page",
    title: "Test Page",
    description: "Test page description",
    created_at: now,
    updated_at: now,
  };
}

export class TestContentExtractionService implements ContentExtractionServiceInterface {
  private pageContent: PageContent = {
    cleanedHtml: "<html><body>Test page content</body></html>",
    innerText: "Test page content",
  };

  private pageMetadata = buildDefaultPageMetadata();

  private fetchImageResult: FetchImageResult = {
    bytesBase64: "",
    mimeType: "image/jpeg",
  };

  setPageContent(pageContent: PageContent) {
    this.pageContent = pageContent;
  }

  setPageMetadata(
    pageMetadata: Omit<
      PageEntity,
      "id" | "type" | "user_id" | "tag_ids" | "html" | "full_text"
    >,
  ) {
    this.pageMetadata = pageMetadata;
  }

  private fetchImageError: Error | null = null;

  setFetchImageResult(fetchImageResult: FetchImageResult) {
    this.fetchImageResult = fetchImageResult;
  }

  /** Makes each later `fetchImage` call fail with `error`, or not with null. */
  setFetchImageError(error: Error | null) {
    this.fetchImageError = error;
  }

  async fetchImage(_url: string): Promise<FetchImageResult> {
    if (this.fetchImageError) throw this.fetchImageError;
    return this.fetchImageResult;
  }

  getCurrentPageContent(): PageContent {
    return this.pageContent;
  }

  getCurrentPageText(): string {
    return this.pageContent.innerText;
  }

  async getPageMetadata(): Promise<
    Omit<
      PageEntity,
      "id" | "type" | "user_id" | "tag_ids" | "html" | "full_text"
    >
  > {
    return this.pageMetadata;
  }

  async getPageEntityData(): Promise<Partial<PageEntity>> {
    return this.pageMetadata;
  }
}
