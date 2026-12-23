import {
  extractAnnotationEmbedText,
  extractAnnotationFtsText,
} from "./types/annotation";
import { extractBookEmbedText, extractBookFtsText } from "./types/book";
import {
  extractChatThreadFallbackEmbedText,
  extractChatThreadFtsText,
} from "./types/chat-thread";
import {
  extractFacebookEmbedText,
  extractFacebookFtsText,
} from "./types/facebook";
import {
  extractInstagramEmbedText,
  extractInstagramFtsText,
  extractInstagramProfileEmbedText,
  extractInstagramProfileFtsText,
} from "./types/instagram";
import { extractImageEmbedText, extractImageFtsText } from "./types/image";
import {
  extractLinkedInEmbedText,
  extractLinkedInFtsText,
} from "./types/linkedin";
import {
  extractLinkedInCompanyEmbedText,
  extractLinkedInCompanyFtsText,
} from "./types/linkedin-company";
import {
  extractLinkedInProfileEmbedText,
  extractLinkedInProfileFtsText,
} from "./types/linkedin-profile";
import { extractPdfEmbedText, extractPdfFtsText } from "./types/pdf";
import { extractRedditEmbedText, extractRedditFtsText } from "./types/reddit";
import {
  extractSubredditEmbedText,
  extractSubredditFtsText,
} from "./types/subreddit";
import {
  extractSubstackPublicationEmbedText,
  extractSubstackPublicationFtsText,
} from "./types/substack-publication";
import { extractTiktokEmbedText, extractTiktokFtsText } from "./types/tiktok";
import {
  extractRumbleChannelEmbedText,
  extractRumbleChannelFtsText,
  extractRumbleEmbedText,
  extractRumbleFtsText,
} from "./types/rumble";
import {
  extractTranscribedMediaEmbedText,
  extractTranscribedMediaFtsText,
} from "./types/transcribed-media";
import {
  extractTwitterEmbedText,
  extractTwitterFtsText,
} from "./types/twitter";
import {
  extractTwitterProfileEmbedText,
  extractTwitterProfileFtsText,
} from "~/features/core/utils/twitter-profile-text";
import {
  extractWebEmbedText,
  extractWebFtsText,
  extractWebRerankText,
} from "./types/web";
import {
  extractYoutubeChannelEmbedText,
  extractYoutubeChannelFtsText,
} from "./types/youtube-channel";
import {
  extractYoutubeEmbedText,
  extractYoutubeFtsText,
} from "./types/youtube";

type MaybePromise<T> = T | Promise<T>;

export type ExtractedTextMode = "fts" | "embed" | "rerank";

interface ContentTextExtractor {
  extractFtsText: (row: Record<string, unknown>) => MaybePromise<string>;
  extractEmbedText: (row: Record<string, unknown>) => MaybePromise<string>;
  extractRerankText?: (row: Record<string, unknown>) => MaybePromise<string>;
}

const emptyExtractor: ContentTextExtractor = {
  extractFtsText: () => "",
  extractEmbedText: () => "",
};

const CONTENT_TEXT_EXTRACTORS: Record<string, ContentTextExtractor> = {
  annotation: {
    extractFtsText: extractAnnotationFtsText,
    extractEmbedText: extractAnnotationEmbedText,
  },
  book: {
    extractFtsText: extractBookFtsText,
    extractEmbedText: extractBookEmbedText,
  },
  audiobook: {
    extractFtsText: extractBookFtsText,
    extractEmbedText: extractBookEmbedText,
  },
  chatThread: {
    extractFtsText: extractChatThreadFtsText,
    extractEmbedText: extractChatThreadFallbackEmbedText,
  },
  chatgpt: {
    extractFtsText: extractWebFtsText,
    extractEmbedText: extractWebEmbedText,
    extractRerankText: extractWebRerankText,
  },
  facebook: {
    extractFtsText: extractFacebookFtsText,
    extractEmbedText: extractFacebookEmbedText,
  },
  instagram: {
    extractFtsText: extractInstagramFtsText,
    extractEmbedText: extractInstagramEmbedText,
  },
  instagramProfile: {
    extractFtsText: extractInstagramProfileFtsText,
    extractEmbedText: extractInstagramProfileEmbedText,
  },
  image: {
    extractFtsText: extractImageFtsText,
    extractEmbedText: extractImageEmbedText,
  },
  linkedin: {
    extractFtsText: extractLinkedInFtsText,
    extractEmbedText: extractLinkedInEmbedText,
  },
  linkedinCompany: {
    extractFtsText: extractLinkedInCompanyFtsText,
    extractEmbedText: extractLinkedInCompanyEmbedText,
  },
  linkedinProfile: {
    extractFtsText: extractLinkedInProfileFtsText,
    extractEmbedText: extractLinkedInProfileEmbedText,
  },
  pdf: {
    extractFtsText: extractPdfFtsText,
    extractEmbedText: extractPdfEmbedText,
  },
  reddit: {
    extractFtsText: extractRedditFtsText,
    extractEmbedText: extractRedditEmbedText,
  },
  substackPublication: {
    extractFtsText: extractSubstackPublicationFtsText,
    extractEmbedText: extractSubstackPublicationEmbedText,
  },
  subreddit: {
    extractFtsText: extractSubredditFtsText,
    extractEmbedText: extractSubredditEmbedText,
  },
  selector: emptyExtractor,
  tiktok: {
    extractFtsText: extractTiktokFtsText,
    extractEmbedText: extractTiktokEmbedText,
  },
  rumble: {
    extractFtsText: extractRumbleFtsText,
    extractEmbedText: extractRumbleEmbedText,
  },
  rumbleChannel: {
    extractFtsText: extractRumbleChannelFtsText,
    extractEmbedText: extractRumbleChannelEmbedText,
  },
  transcribedMedia: {
    extractFtsText: extractTranscribedMediaFtsText,
    extractEmbedText: extractTranscribedMediaEmbedText,
  },
  twitter: {
    extractFtsText: extractTwitterFtsText,
    extractEmbedText: extractTwitterEmbedText,
  },
  twitterProfile: {
    extractFtsText: extractTwitterProfileFtsText,
    extractEmbedText: extractTwitterProfileEmbedText,
  },
  youtubeChannel: {
    extractFtsText: extractYoutubeChannelFtsText,
    extractEmbedText: extractYoutubeChannelEmbedText,
  },
  web: {
    extractFtsText: extractWebFtsText,
    extractEmbedText: extractWebEmbedText,
    extractRerankText: extractWebRerankText,
  },
  youtube: {
    extractFtsText: extractYoutubeFtsText,
    extractEmbedText: extractYoutubeEmbedText,
  },
};

function getContentTextExtractor(type: string): ContentTextExtractor | null {
  return CONTENT_TEXT_EXTRACTORS[type] ?? null;
}

export async function extractContentText(
  type: string,
  row: Record<string, unknown>,
  mode: ExtractedTextMode,
): Promise<string> {
  const extractor = getContentTextExtractor(type);
  if (!extractor) {
    return "";
  }

  if (mode === "rerank") {
    const rerankText = await extractor.extractRerankText?.(row);
    return rerankText ?? (await extractor.extractFtsText(row));
  }

  const text =
    mode === "fts"
      ? await extractor.extractFtsText(row)
      : await extractor.extractEmbedText(row);
  return text;
}
