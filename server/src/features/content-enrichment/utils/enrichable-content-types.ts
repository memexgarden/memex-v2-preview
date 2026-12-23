export type EnrichableContentType =
  | "annotation"
  | "book"
  | "chatThread"
  | "chatgpt"
  | "claude"
  | "facebook"
  | "image"
  | "instagram"
  | "instagramProfile"
  | "linkedin"
  | "linkedinCompany"
  | "linkedinProfile"
  | "pdf"
  | "reddit"
  | "rumble"
  | "rumbleChannel"
  | "substackPublication"
  | "selector"
  | "substack"
  | "subreddit"
  | "tiktok"
  | "transcribedMedia"
  | "twitter"
  | "twitterProfile"
  | "youtubeChannel"
  | "web"
  | "youtube"
  | "youtubeShorts";

export const ENRICHABLE_CONTENT_TYPES = new Set<EnrichableContentType>([
  "annotation",
  "book",
  "chatThread",
  "chatgpt",
  "claude",
  "facebook",
  "image",
  "instagram",
  "instagramProfile",
  "linkedin",
  "linkedinCompany",
  "linkedinProfile",
  "pdf",
  "reddit",
  "rumble",
  "rumbleChannel",
  "substackPublication",
  "selector",
  "substack",
  "subreddit",
  "tiktok",
  "transcribedMedia",
  "twitter",
  "twitterProfile",
  "youtubeChannel",
  "web",
  "youtube",
  "youtubeShorts",
]);
