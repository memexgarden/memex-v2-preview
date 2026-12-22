import type { FetchImageResult } from "@/features/image-support/logic/types";
import type { PageContent } from "@/features/page-interactions/types";
import type {
  PageEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";

export interface ContentExtractionServiceInterface {
  fetchImage(url: string): Promise<FetchImageResult>;
  getCurrentPageContent(): PageContent;
  getCurrentPageText(): string;
  getPageMetadata(): Promise<
    Omit<
      PageEntity,
      "id" | "type" | "user_id" | "tag_ids" | "html" | "full_text"
    >
  >;
  getPageEntityData(): Promise<Partial<PageEntity | SubstackPostEntity>>;
}
