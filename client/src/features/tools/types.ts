import type { AuthBackgroundRemoteInterface } from "@/features/auth/logic/types";
import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";

export type SupportedLanguage = "en" | "de";
type ToolStatus = "active" | "soon";
export type YoutubeToolMode = "transcript" | "summary" | "notes";

export type MultilingualText = {
  [key in SupportedLanguage]?: string;
};

export type ContentBlock =
  | { type: "h1"; text: MultilingualText }
  | { type: "h2"; text: MultilingualText }
  | { type: "h3"; text: MultilingualText }
  | { type: "h4"; text: MultilingualText }
  | { type: "paragraph"; text: MultilingualText }
  | { type: "table"; headers: MultilingualText[]; rows: MultilingualText[][] };

interface FAQItem {
  question: MultilingualText;
  answer: MultilingualText;
}

export interface ToolPageConfig {
  slug: string;
  updatedAt?: string;
  title: MultilingualText;
  description: MultilingualText;
  ogImage?: string;
  toolType:
    | "placeholder"
    | "pdf"
    | "web"
    | "youtube"
    | "youtube-rss"
    | "kindle"
    | "x-posts";
  status?: ToolStatus;
  mode?: YoutubeToolMode;
  seoTitle?: MultilingualText;
  seoDescription?: MultilingualText;
  faqs?: FAQItem[];
  blogContent: ContentBlock[];
}

type ToolPageInteractions = Pick<
  PageInteractionsBackgroundRemoteInterface,
  | "fetchPdfBytesByUrl"
  | "getCurrentUserLibraryEntryIdForContentId"
  | "saveContentEntity"
  | "uploadPdfSourceForIngestion"
>;

/** The part of the web platform that the tools use. */
export interface ToolWebPlatform {
  bgModules: {
    auth: Pick<AuthBackgroundRemoteInterface, "ensureAnonymousUser">;
    errorHandling: Pick<ErrorHandlingBackgroundRemoteInterface, "events">;
    pageInteractions: ToolPageInteractions;
  };
}
