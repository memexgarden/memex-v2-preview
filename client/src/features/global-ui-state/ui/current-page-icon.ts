import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { IconKeys, IconSource } from "@/features/icons/types";
import {
  FileIcon,
  GlobeIcon,
  ImageIcon,
  PlayIcon,
  PlusIcon,
} from "@/features/icons/ui";

/** The icon that shows the type of a content entity. */
export const getCurrentPageIcon = (
  contentEntity: ContentEntity,
): IconSource => {
  if (contentEntity.type === "web" || contentEntity.type === "substack") {
    return contentEntity.favicon_url as IconKeys;
  }
  if (contentEntity.type === "pdf") {
    return FileIcon;
  }
  if (contentEntity.type === "image") {
    return ImageIcon;
  }
  if (
    contentEntity.type === "youtube" ||
    contentEntity.type === "youtubeShorts"
  ) {
    return "youtubeLogo";
  }
  if (contentEntity.type === "tiktok") {
    return "tiktokLogo";
  }
  if (contentEntity.type === "twitter") {
    return "twitterLogo";
  }
  if (contentEntity.type === "twitterProfile") {
    return "twitterLogo";
  }
  if (contentEntity.type === "facebook") {
    return GlobeIcon;
  }
  if (contentEntity.type === "linkedin") {
    return "linkedin";
  }
  if (contentEntity.type === "reddit") {
    return "reddit";
  }
  if (contentEntity.type === "subreddit") {
    return "reddit";
  }
  if (contentEntity.type === "transcribedMedia") {
    return PlayIcon;
  }
  return PlusIcon;
};
