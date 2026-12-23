import type { Effect } from "effect";
import type {
  YoutubeContentEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import type {
  FetchTranscriptInput,
  FetchTranscriptOutput,
} from "@app/common/features/youtube/types";
import type {
  SummarizeYoutubeTranscriptInput,
  YoutubeTranscriptDataLogicInterface,
} from "~/features/youtube/types";
import type { FunctionHandlerDeps } from "./types";

type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest]
  ? Rest
  : never;

export type YoutubeTranscriptWorkflow = {
  hydrateStoredTranscript: <T extends Partial<YoutubeVideoLikeContentEntity>>(
    entity: T,
    deps: FunctionHandlerDeps,
  ) => Promise<T>;
  hydrateStoredTranscriptEffect: <
    T extends Partial<YoutubeVideoLikeContentEntity>,
  >(
    entity: T,
    deps: FunctionHandlerDeps,
  ) => Effect.Effect<T, unknown>;
  getMetadata: (
    deps: FunctionHandlerDeps,
    ...params: Tail<
      Parameters<YoutubeTranscriptDataLogicInterface["getYoutubeMetadataData"]>
    >
  ) => Promise<Partial<YoutubeContentEntity>>;
  getCaptions: (
    input: Omit<
      Parameters<
        YoutubeTranscriptDataLogicInterface["getYoutubeTranscriptDataOnly"]
      >[0],
      "userId"
    >,
    deps: FunctionHandlerDeps,
  ) => Promise<Partial<YoutubeContentEntity>>;
  transcribeAudio: (
    input: Parameters<
      YoutubeTranscriptDataLogicInterface["transcribeYoutubeAudio"]
    >[0],
    deps: FunctionHandlerDeps,
  ) => ReturnType<
    YoutubeTranscriptDataLogicInterface["transcribeYoutubeAudio"]
  >;
  fetchTranscript: (
    payload: FetchTranscriptInput,
    deps: FunctionHandlerDeps,
  ) => Effect.Effect<FetchTranscriptOutput, unknown>;
  summarizeTranscript: (
    input: SummarizeYoutubeTranscriptInput,
    deps: FunctionHandlerDeps,
  ) => Promise<{ success: boolean; summary?: string }>;
};
