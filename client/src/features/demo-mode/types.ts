import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";

export const HERO_PREVIEW_SLUG = "hero-preview";
export const LANDING_DEMO_WEB_SOURCE_URL =
  "https://www.slatestarcodexabridged.com/Meditations-On-Moloch";
export const LANDING_DEMO_YOUTUBE_VIDEO_ID = "jM-b5-uD6jU";

export interface PreviewLibrary {
  entities: ContentEntity[];
  tags: TagEntity[];
  assets: Map<string, string>;
}

export function createDemoTagEntity(params: {
  id: string;
  name: string;
}): TagEntity {
  const now = Date.now();
  return {
    id: params.id,
    name: params.name,
    created_at: now,
    updated_at: now,
  };
}
