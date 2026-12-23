import type { JSONContent } from "@tiptap/react";
import { describe, expect, it } from "vitest";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type {
  ContentEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import steveJobsVideo from "@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import {
  getPublicImageUrl,
  getPublicPdfImageSelectorImageUrl,
} from "@app/common/features/image-support/utils/image-url";
import { resolveContentEntityByAnyIdFromCache } from "@/features/core/utils/content-entity-resolver";
import { buildReferenceRuntimeFromDisplayData } from "./reference-utils";
import {
  normalizeDocForStorage,
  toStorageReference,
} from "./reference-storage";

const TIMES = { created_at: 0, updated_at: 0 };
const USER_ID = "c64e6a9b-8fec-4bdb-ad0a-a3cdc6aa9895";
const runtimeConfig = createAppRuntimeConfig();
const thumbnailUrl = `https://i.ytimg.com/vi/${steveJobsVideo.videoId}/hqdefault.jpg`;
const userImageUrl = getPublicImageUrl(
  { userId: USER_ID, imageId: "image-1" },
  runtimeConfig,
);

/** A saved video, built from the captured YouTube fixture. */
const video: YoutubeContentEntity = {
  id: mapSharedContentIdDeterministicSync({
    type: "youtube",
    externalId: steveJobsVideo.videoId,
  }),
  type: "youtube",
  external_id: steveJobsVideo.videoId,
  url: steveJobsVideo.url,
  title: steveJobsVideo.videoInfo.title,
  description: steveJobsVideo.videoInfo.description,
  channel_id: steveJobsVideo.videoInfo.channel_id,
  channel_title: steveJobsVideo.videoInfo.channel_title,
  media: [
    {
      type: "video",
      original_url: steveJobsVideo.url,
      thumbnail: {
        type: "image",
        original_url: thumbnailUrl,
      },
    },
  ],
  published_at: 0,
  ...TIMES,
} as YoutubeContentEntity;

const pdf = { id: "pdf-1", type: "pdf", title: "Memex", ...TIMES };
const image = {
  id: "image-1",
  type: "image",
  description: "A desk",
  ...TIMES,
};
const chat = {
  id: "chat-1",
  type: "chatThread",
  title: video.title,
  messages: [{ id: "message-1" }, { id: "message-2" }],
  ...TIMES,
};
const note = {
  id: "note-1",
  type: "annotation",
  text: "Watch this",
  content: {
    type: "doc",
    content: [{ type: "memex-reference", attrs: { contentId: video.id } }],
  },
  ...TIMES,
};
const selector = (id: string, type: string, fields: object = {}) => ({
  id,
  type: "selector",
  selector_type: type,
  target_id: video.id,
  ...TIMES,
  ...fields,
});

const entities = [
  video,
  pdf,
  image,
  chat,
  note,
  selector("quote", "text_selector", { quote: video.title, color: 2 }),
  selector("range", "media_range", { start_time: 12, end_time: 20 }),
  selector("line", "transcript_chunk", {
    start_time: 3,
    text: video.title,
    speaker_id: 1,
  }),
  selector("frame", "video_screenshot", {
    start_time: 5,
    image_id: image.id,
  }),
  selector("described", "image_description", { quote: "Two chairs" }),
  selector("pdf-image", "image", {
    target_id: pdf.id,
    description: "Figure 1",
    color: 2,
  }),
  selector("page-image", "image", { image_id: image.id }),
  selector("drawing", "drawing", { target_id: pdf.id }),
] as unknown as ContentEntity[];

const cache = Object.fromEntries(
  entities.map((entity) => [entity.id, entity]),
) as Record<string, ContentEntity>;

function build(
  contentId: string,
  options?: {
    editorRole?: "user" | "assistant";
    tagId?: string;
    chatMessageId?: string;
    loading?: boolean;
    signedOut?: boolean;
  },
) {
  return buildReferenceRuntimeFromDisplayData({
    attrs: {
      contentId,
      tagId: options?.tagId,
      chatMessageId: options?.chatMessageId,
    },
    editorRole: options?.editorRole ?? "user",
    runtimeConfig,
    referenceResolutionState: options?.loading ? "loading" : "settled",
    userId: options?.signedOut ? undefined : USER_ID,
    resolver: {
      resolveContentEntityByAnyId: <T extends ContentEntity>(id?: string) =>
        resolveContentEntityByAnyIdFromCache<T>(cache, id),
      getReferencesForContentEntityId: () => undefined,
    },
    readTag: (id) =>
      id === "tag-1" ? { id, name: "health", ...TIMES } : undefined,
    readView: (id) =>
      id === "view-1" ? { title: "Later", favicon: "icon" } : undefined,
    readHighlightColors: () =>
      ({
        config: { colors: { 1: { value: "yellow" }, 2: { value: "blue" } } },
      }) as never,
  });
}

describe("buildReferenceRuntimeFromDisplayData", () => {
  it.each<{
    name: string;
    contentId: string;
    options?: Parameters<typeof build>[1];
    referenceType: string;
    attrs: Record<string, unknown>;
  }>([
    {
      name: "a saved video",
      contentId: video.id,
      referenceType: "youtube",
      attrs: {
        title: video.title,
        url: video.url,
        youtubeId: video.external_id,
      },
    },
    {
      name: "a view",
      contentId: "view:view-1",
      referenceType: "view",
      attrs: { title: "Later", favicon: "icon" },
    },
    {
      name: "a tag",
      contentId: "tag:tag-1",
      referenceType: "tag",
      attrs: { title: "health", tagId: "tag-1" },
    },
    {
      name: "a tag on a page",
      contentId: "missing",
      options: { tagId: "tag-1" },
      referenceType: "tag",
      attrs: { title: "health", tagId: "tag-1", contentId: "missing" },
    },
    {
      name: "the whole library",
      contentId: "everythingMemex",
      referenceType: "page",
      attrs: { title: "Everything you saved", contentId: "everythingMemex" },
    },
    {
      name: "a chat message",
      contentId: chat.id,
      options: { chatMessageId: "message-2" },
      referenceType: "chat-message",
      attrs: { title: `${video.title} · Message 2`, chatMessageNumber: 2 },
    },
    {
      name: "a note, with the address of the page it refers to",
      contentId: note.id,
      referenceType: "annotation",
      attrs: { highlight: "Watch this", contentId: note.id, url: video.url },
    },
    {
      name: "an image",
      contentId: image.id,
      referenceType: "image",
      attrs: { comment: "A desk", imageUrl: userImageUrl },
    },
    {
      name: "a text highlight",
      contentId: "quote",
      referenceType: "text-selector",
      attrs: { title: video.title, highlight: video.title, color: "blue" },
    },
    {
      name: "a video range",
      contentId: "range",
      referenceType: "youtube-range-selector",
      attrs: { startTime: 12, endTime: 20, youtubeId: video.external_id },
    },
    {
      name: "a transcript line",
      contentId: "line",
      referenceType: "video_transcript",
      attrs: { startTime: 3, text: video.title, speakerId: "1" },
    },
    {
      name: "a video frame",
      contentId: "frame",
      referenceType: "youtube-screenshot",
      attrs: { startTime: 5, imageId: image.id, imageUrl: userImageUrl },
    },
    {
      name: "a described image",
      contentId: "described",
      referenceType: "image",
      attrs: {
        comment: "Two chairs",
        imageId: "described",
        imageUrl: thumbnailUrl,
      },
    },
    {
      name: "an image in a PDF",
      contentId: "pdf-image",
      referenceType: "image",
      attrs: {
        comment: "Figure 1",
        colorValue: "blue",
        imageUrl: getPublicPdfImageSelectorImageUrl(
          {
            pdfContentEntityId: pdf.id,
            imageSelectorContentEntityId: "pdf-image",
          },
          runtimeConfig,
        ),
      },
    },
    {
      name: "an image on a page",
      contentId: "page-image",
      referenceType: "image",
      attrs: { comment: "A desk", imageId: image.id, imageUrl: userImageUrl },
    },
    {
      name: "an image on a page without a user",
      contentId: "page-image",
      options: { signedOut: true },
      referenceType: "image",
      attrs: { imageId: image.id, imageUrl: undefined },
    },
    {
      name: "a drawing",
      contentId: "drawing",
      referenceType: "drawing",
      attrs: { title: "PDF drawing" },
    },
  ])("shows $name", ({ contentId, options, referenceType, attrs }) => {
    expect(build(contentId, options)).toMatchObject({
      referenceType,
      attrs: { ...attrs, isLoading: false, isError: false, referenceType },
    });
  });

  it("uses chips for answers, tags and drawings, and blocks for the rest", () => {
    const layout = (...args: Parameters<typeof build>) => {
      const { nodeName, renderType } = build(...args);
      return `${nodeName} ${renderType}`;
    };
    const chip = "memex-inline-reference small";
    const block = "memex-block-reference big";

    expect(layout(video.id)).toBe(block);
    expect(layout("quote")).toBe(block);
    expect(layout("tag:tag-1")).toBe(chip);
    expect(layout("drawing")).toBe(chip);
    expect(layout(video.id, { editorRole: "assistant" })).toBe(chip);
    expect(layout("quote", { editorRole: "assistant" })).toBe(chip);
    expect(layout(image.id, { editorRole: "assistant" })).toBe(block);
    expect(layout("frame", { editorRole: "assistant" })).toBe(block);
  });

  it("shows an unknown reference as loading, then as an error", () => {
    expect(build("missing", { loading: true }).attrs).toMatchObject({
      title: "Saved content",
      isLoading: true,
      isError: false,
    });
    expect(build("missing").attrs).toMatchObject({
      title: "Saved content",
      isLoading: true,
      isError: true,
    });
    expect(build("missing", { tagId: "missing" }).attrs).toMatchObject({
      tagId: "missing",
      isError: true,
    });
  });
});

describe("stored references", () => {
  it("reads old and new attribute names, and stores only the IDs and times", () => {
    expect(
      toStorageReference({
        content_id: video.id,
        chat_message_number: "2",
        start_time: "12",
        end_time: -1,
      }),
    ).toEqual({
      contentId: video.id,
      chatMessageNumber: 2,
      startTime: 12,
      endTime: undefined,
    });

    const runtimeDocument: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "See " },
            {
              type: "memex-inline-reference",
              attrs: { contentId: video.id, title: video.title, startTime: 12 },
            },
          ],
        },
      ],
    };
    expect(normalizeDocForStorage(runtimeDocument)).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "See " },
            {
              type: "memex-reference",
              attrs: { contentId: video.id, start_time: 12 },
            },
          ],
        },
      ],
    });
  });
});
