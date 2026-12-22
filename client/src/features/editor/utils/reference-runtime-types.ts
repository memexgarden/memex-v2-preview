import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { BaseGlobalUILogicType } from "@/features/core/live/ui/types";
import type { MemexContentEntityResolver } from "@/features/core/utils/content-entity-resolver";
import type { MemexReferenceStorageAttrs } from "./reference-storage";

type ReferenceSettings =
  BaseGlobalUILogicType["plugins"]["settings"]["state"]["settings"];

export type ReferenceRuntime = {
  nodeName: "memex-inline-reference" | "memex-block-reference";
  renderType: "big" | "small";
  referenceType:
    | "annotation"
    | "youtube-range-selector"
    | "video_transcript"
    | "transcript-segment"
    | "youtube-segment"
    | "youtube-screenshot"
    | "text-selector"
    | "image"
    | "drawing"
    | "tag"
    | "page"
    | "page-segment"
    | "reddit"
    | "linkedin"
    | "twitter"
    | "youtube"
    | "chat-thread"
    | "chat-message"
    | "view";
};

export type ReferenceDisplayData = {
  attrs: MemexReferenceStorageAttrs;
  editorRole: "user" | "assistant";
  runtimeConfig: ImageUrlRuntimeConfig;
  referenceResolutionState: "loading" | "settled";
  userId?: string;
  resolver: Pick<
    MemexContentEntityResolver,
    "resolveContentEntityByAnyId" | "getReferencesForContentEntityId"
  >;
  readTag: (id: string) => TagEntity | undefined;
  readView: (id: string) => { title: string; favicon?: string } | undefined;
  readHighlightColors: () =>
    NonNullable<ReferenceSettings>["highlightColors"] | undefined;
};

/** What a stored reference points to, before the layout of its node. */
export type ResolvedReference = {
  data: Record<string, unknown> | null;
  referenceType: ReferenceRuntime["referenceType"] | null;
  contentIdToUse: string | undefined;
  content: ContentEntity | null;
};

export type ResolveEntityByAnyId = (id?: string) => ContentEntity | null;
