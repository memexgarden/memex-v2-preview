import type { Effect } from "effect";
import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { ResultTemplateMetadata } from "@app/common/features/result-templates/types";

export type ComposerAttachment = {
  type: "text";
  text: string;
  _meta: {
    "openai/title": string;
    "memex/contentId": string;
  };
};

export type ComposerContext = {
  available: boolean;
  content: ComposerAttachment[];
};

export interface ComposerServiceInterface {
  getContext(): Effect.Effect<ComposerContext, unknown>;
  updateContext(content: ComposerAttachment[]): Effect.Effect<void, unknown>;
}

export type ComposerReference = {
  id: string;
  title: string;
} & (
  | { kind?: "content"; metadata: ResultTemplateMetadata }
  | { kind: "search"; sourceUrl: string; text: string }
);

export type ChatGptComposerEvent = { type: "nothing" };

export interface ChatGptComposerRemoteInterface extends BackgroundModuleRemoteInterface<ChatGptComposerEvent> {
  hasHostConnection(): Promise<boolean>;
  isAvailable(): Promise<boolean>;
  addReference(reference: ComposerReference): Promise<void>;
}
