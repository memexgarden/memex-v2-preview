import { createContext, type MouseEvent, type ReactNode } from "react";
import type { Content } from "@tiptap/react";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { MemexContentEntityResolver } from "@/features/core/utils/content-entity-resolver";

type RenderNestedContent = (options: {
  content: Content;
  selectorId?: string;
  highlightQuery?: string;
}) => ReactNode;

export type MemexReferenceActivation = {
  event: MouseEvent;
  contentId?: string | null;
  targetContentId?: string | null;
  referenceType?: string | null;
  startTime?: number;
  endTime?: number;
  attrs: Record<string, unknown>;
};

export type ReferenceMouseEvent = MemexReferenceActivation["event"];

export type MemexEditorContextValue = {
  assetUserId?: string;
  currentContentEntityId?: string;
  editorContext?: "notes" | "agent-chat";
  highlightQuery?: string;
  onReferenceActivate?: (params: MemexReferenceActivation) => boolean | void;
  renderNestedContent?: RenderNestedContent;
  referenceResolutionState?: "loading" | "settled";
};

export const ExternalReferenceCountersContext = createContext<
  Record<string, number> | undefined
>(undefined);
export const DepthContext = createContext<number>(0);
export const MemexReferenceEmbedModeContext = createContext<
  "default" | "inline-youtube"
>("default");
export const MemexEditorContext = createContext<MemexEditorContextValue>({});
export const MemexEditorRuntimeContext = createContext<ExtUIContextType | null>(
  null,
);

export const MemexContentEntityResolverContext =
  createContext<MemexContentEntityResolver | null>(null);
