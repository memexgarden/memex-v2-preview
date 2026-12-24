import type { ToolPageConfig } from "../../types";
import exportTopXPosts from "./export-top-x-posts.json";
import kindleMyclippingsViewer from "./kindle-myclippings-viewer.json";
import pdfAnnotateExport from "./pdf-annotate-export.json";
import pdfSummarizer from "./pdf-summarizer.json";
import websiteAnnotateExport from "./website-annotate-export.json";
import youtubeNoteTaker from "./youtube-note-taker.json";
import youtubeRssFeedGenerator from "./youtube-rss-feed-generator.json";
import youtubeSummarizer from "./youtube-summarizer.json";
import youtubeTranscriber from "./youtube-transcriber.json";
import youtubeTranslator from "./youtube-translator.json";

// The website routes, the sitemap and the overview list the pages in this order.
export const toolPages = [
  youtubeTranscriber,
  youtubeSummarizer,
  youtubeNoteTaker,
  youtubeRssFeedGenerator,
  youtubeTranslator,
  kindleMyclippingsViewer,
  pdfAnnotateExport,
  websiteAnnotateExport,
  exportTopXPosts,
  pdfSummarizer,
] as ToolPageConfig[];
