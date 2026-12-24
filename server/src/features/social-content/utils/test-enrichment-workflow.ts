import { Effect } from "effect";
import { createContentEnrichmentWorkflow } from "../../core/live/create-content-enrichment-workflow";
import type {
  ContentEnrichmentWorkflow,
  FunctionHandlerDeps,
} from "../../core/handlers/types";
import { createRecordedDeps } from "./test-recorded-deps";

export const PATCH = "storage.pageInteractions.patchContentEntityMetadata";
export const HAS_ASSET = "storage.social.hasImageAsset";
export const REPORT = "services.backendSentry.captureException";

/**
 * The real enrichers from their composition root. Storage and outside services
 * are recorded answers.
 */
export function createEnrichmentWorld(answers: Record<string, unknown> = {}) {
  const world = createRecordedDeps({
    values: { userId: "reader" },
    answers: {
      [PATCH]: undefined,
      [HAS_ASSET]: false,
      [REPORT]: undefined,
      describeImage: "A paid description",
      "contentSummaryWorkflow.summarizeForIndexing": "A paid summary",
      ...answers,
    },
  });
  const deps = world.deps as FunctionHandlerDeps & {
    describeImage(input: unknown): string;
  };
  // An answer can throw, as the provider can fail.
  const describe = (input: unknown) =>
    Effect.try({ try: () => deps.describeImage(input), catch: (e) => e });
  const workflow = createContentEnrichmentWorkflow({
    storage: deps.storage,
    services: deps.services,
    contentSummaryWorkflow: deps.contentSummaryWorkflow,
    twitter: {
      uploadTwitterProfileImageAsset: () =>
        Promise.reject(new Error("No X profile")),
    },
    instagramContentData: {
      getInstagramPostData: () => Promise.reject(new Error("No post data")),
      getInstagramProfileData: () =>
        Promise.reject(new Error("No profile data")),
    },
    imageAnalysis: {
      analyzeRemoteImageForIndexing: describe,
      analyzeTransformedStorageImage: describe,
    } as never,
  });

  return {
    ...world,
    /** The stored metadata patches in order. */
    patches: () =>
      world
        .inputs(PATCH)
        .map((input) => (input as { patch: Record<string, unknown> }).patch),
    /** The context of each reported failure. */
    reports: () =>
      world.calls
        .filter(({ path }) => path === REPORT)
        .map(({ args }) => (args[1] as { context: string }).context),
    /** Runs an enricher as a save does, and waits for both of its parts. */
    async enrich(
      enricher: Extract<
        keyof ContentEnrichmentWorkflow,
        | "enrichImageContent"
        | "enrichInstagramContent"
        | "enrichLinkedInContent"
        | "enrichRumbleContent"
        | "enrichYoutubeChannelContent"
      >,
      payload: Record<string, unknown> = {},
    ) {
      const result = await workflow[enricher](
        {
          entity_id: "row-1",
          waitForEnrichment: true,
          skipBilling: true,
          ...payload,
        },
        deps,
      );
      if (!("requiredResult" in result)) {
        return Promise.allSettled([result]);
      }
      return Promise.allSettled([
        result.requiredResult,
        result.backgroundResult,
      ]);
    },
  };
}

/** Fails the first call, as a short loss of the connection does. */
export function failOnce(message = "connection lost") {
  let calls = 0;
  return () => {
    calls += 1;
    if (calls === 1) throw new Error(message);
  };
}

export const refuse = (message: string) => () => {
  throw new Error(message);
};

/** One failure for the caller. The background part does not repeat it. */
export const FAILED_ONCE = [
  { status: "rejected" },
  { status: "fulfilled", value: { success: false, updated: false } },
];
