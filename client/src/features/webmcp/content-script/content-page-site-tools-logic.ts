import { Logic } from "@app/common/features/core/logic/logic";
import { blobToBase64 } from "@/utils/blob-utils.browser";
import type {
  MediaTranscription,
  VideoMetadata,
} from "@app/common/features/media-transcription/types";
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import type { ContentScriptServices } from "@/services/content-script/types";
import {
  type WebMcpToolRegistrationServiceInterface,
  toWebMcpToolResult,
  type WebMcpToolDefinition,
} from "../services/native-tool-registration";

export type SiteToolHighlightPassage = {
  exact: string;
  prefix?: string;
  suffix?: string;
};

export type SiteToolHighlightResult = {
  exact: string;
  selectorId?: string;
  status: "highlighted" | "not-found";
};

interface ContentPageSiteToolsLogicDeps {
  document: Document;
  registration: WebMcpToolRegistrationServiceInterface;
  window: Window;
  services: Pick<
    ContentScriptServices,
    "audioExtraction" | "browserFile" | "contentExtraction" | "logger"
  >;
  bgModules: Pick<
    BackgroundModuleRemoteInterfaces,
    "mediaTranscription" | "pageInteractions"
  >;
  videoMetadata: {
    findCurrentTweetVideoElement(params: {
      document: Document;
      pageUrl: string;
    }): HTMLVideoElement | null;
    extractVideoMetadata(params: {
      video: HTMLVideoElement;
      pageUrl: string;
      pageTitle: string;
    }): VideoMetadata;
    getVideoTranscriptionLookupKeys(metadata: VideoMetadata): string[];
  };
  highlightPassages: (params: {
    passages: SiteToolHighlightPassage[];
    color: number;
  }) => Promise<SiteToolHighlightResult[]>;
}

export class ContentPageSiteToolsLogic extends Logic<
  ContentPageSiteToolsLogicDeps,
  Record<string, never>
> {
  constructor(deps: ContentPageSiteToolsLogicDeps) {
    super({ deps, initialState: {} });
  }

  mount(): void {
    this.deps.registration.mount(this.getToolDefinitions());
  }

  unmount(): void {
    this.deps.registration.unmount();
  }

  private getToolDefinitions(): WebMcpToolDefinition[] {
    return [
      {
        name: "memex_get_current_content",
        title: "Get current page content with Memex",
        description:
          "Extract the current page in Memex content-entity shape with full text and optionally cleaned HTML.",
        inputSchema: {
          type: "object",
          properties: {
            includeHtml: {
              type: "boolean",
              description: "Include cleaned page HTML in addition to text.",
            },
          },
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
        execute: async (input) => {
          const pageContent =
            this.deps.services.contentExtraction.getCurrentPageContent();
          const page =
            await this.deps.services.contentExtraction.getPageEntityData();
          return toWebMcpToolResult({
            ...page,
            full_text: pageContent.innerText,
            ...(input.includeHtml === true
              ? { html: pageContent.cleanedHtml }
              : {}),
          });
        },
      },
      {
        name: "memex_save_current_page",
        title: "Save current page to Memex",
        description:
          "Save the current page to Memex and return the saved content entity.",
        inputSchema: {
          type: "object",
          properties: {
            waitForEnrichment: {
              type: "boolean",
              description: "Wait for Memex enrichment before returning.",
            },
          },
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        execute: async (input) =>
          toWebMcpToolResult(
            await this.deps.bgModules.pageInteractions.saveCurrentPage({
              waitForEnrichment: input.waitForEnrichment !== false,
            }),
          ),
      },
      {
        name: "memex_get_current_transcript",
        title: "Get current media transcript with Memex",
        description:
          "Return an existing Memex transcript for the current page video, or transcribe it when needed.",
        inputSchema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
        execute: async () =>
          toWebMcpToolResult(await this.getCurrentTranscript()),
      },
      {
        name: "memex_highlight_passages",
        title: "Highlight page passages with Memex",
        description:
          "Create and save Memex highlights for exact text passages on the current page. Prefix and suffix context disambiguate repeated text.",
        inputSchema: {
          type: "object",
          properties: {
            passages: {
              type: "array",
              minItems: 1,
              items: {
                type: "object",
                properties: {
                  exact: { type: "string", minLength: 1 },
                  prefix: { type: "string" },
                  suffix: { type: "string" },
                },
                required: ["exact"],
                additionalProperties: false,
              },
            },
            color: {
              type: "integer",
              minimum: 1,
              description: "Memex highlight color number.",
            },
          },
          required: ["passages"],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
        execute: async (input) => {
          const passages = this.parseHighlightPassages(input.passages);
          const color = typeof input.color === "number" ? input.color : 1;
          return toWebMcpToolResult(
            await this.deps.highlightPassages({
              passages,
              color,
            }),
          );
        },
      },
    ];
  }

  private parseHighlightPassages(value: unknown): SiteToolHighlightPassage[] {
    if (!Array.isArray(value) || value.length === 0) {
      throw new Error("passages must be a non-empty array");
    }

    return value.map((passage) => {
      if (
        passage == null ||
        typeof passage !== "object" ||
        Array.isArray(passage) ||
        typeof (passage as Record<string, unknown>).exact !== "string"
      ) {
        throw new Error("Each passage must contain exact text");
      }
      const record = passage as Record<string, unknown>;
      const exact = record.exact as string;
      if (exact.length === 0) {
        throw new Error("Passage exact text cannot be empty");
      }
      return {
        exact,
        ...(typeof record.prefix === "string" ? { prefix: record.prefix } : {}),
        ...(typeof record.suffix === "string" ? { suffix: record.suffix } : {}),
      };
    });
  }

  private async getCurrentTranscript(): Promise<MediaTranscription> {
    const video = this.findCurrentVideo();
    if (video == null) {
      throw new Error("No video found on the current page");
    }

    const metadata = this.deps.videoMetadata.extractVideoMetadata({
      video,
      pageUrl: this.deps.window.location.href,
      pageTitle: this.deps.document.title,
    });
    const identifiers =
      this.deps.videoMetadata.getVideoTranscriptionLookupKeys(metadata);
    const existingTranscription =
      await this.deps.bgModules.mediaTranscription.findExistingTranscription(
        identifiers,
      );
    if (existingTranscription != null) {
      return existingTranscription;
    }

    // The server fetches and transcribes remote media URLs; only
    // page-local blob: sources are extracted in the browser.
    const audioUrl =
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the agent that called the tool still waits for this transcription after the tools unmount.
      await this.deps.services.audioExtraction.getServerTranscriptionUrl(
        video,
        metadata,
      );
    const audioBase64 =
      audioUrl == null
        ? await blobToBase64(
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the agent that called the tool still waits for this transcription after the tools unmount.
            (
              await this.deps.services.audioExtraction.extractAudioFromVideo(
                video,
              )
            ).audioBlob,
            this.deps.services.browserFile,
          )
        : null;
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the transcription that the agent asked for runs to its result also after the tools unmount.
    return this.deps.bgModules.mediaTranscription.transcribeMedia(
      audioBase64,
      metadata,
      identifiers,
      audioUrl ?? undefined,
    );
  }

  private findCurrentVideo(): HTMLVideoElement | null {
    const currentTweetVideo =
      this.deps.videoMetadata.findCurrentTweetVideoElement({
        document: this.deps.document,
        pageUrl: this.deps.window.location.href,
      });
    if (currentTweetVideo != null) {
      return currentTweetVideo;
    }

    const videos = Array.from(
      this.deps.document.querySelectorAll<HTMLVideoElement>("video"),
    );
    return (
      videos.sort(
        (left, right) =>
          this.getVideoRelevanceScore(right) -
          this.getVideoRelevanceScore(left),
      )[0] ?? null
    );
  }

  private getVideoRelevanceScore(video: HTMLVideoElement): number {
    const rect = video.getBoundingClientRect();
    const visibleWidth = Math.max(
      0,
      Math.min(rect.right, this.deps.window.innerWidth) -
        Math.max(rect.left, 0),
    );
    const visibleHeight = Math.max(
      0,
      Math.min(rect.bottom, this.deps.window.innerHeight) -
        Math.max(rect.top, 0),
    );
    const playingBonus = !video.paused && !video.ended ? 1_000_000_000 : 0;
    return playingBonus + visibleWidth * visibleHeight;
  }
}
