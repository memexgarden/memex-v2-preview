import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type {
  ContentEntity,
  VideoScreenshotSelectorEntity,
} from "@app/common/features/page-interactions/types";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { AnnotationEnrichmentLogic } from "./annotation-enrichment-logic";

type Deps = ConstructorParameters<typeof AnnotationEnrichmentLogic>[0];

const ANNOTATION = { id: "note", type: "annotation" } as ContentEntity;

function screenshot(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    type: "selector",
    selector_type: "video_screenshot",
    image_id: `image-${id}`,
    ...overrides,
  } as unknown as VideoScreenshotSelectorEntity;
}

function setup(params: {
  annotation?: ContentEntity;
  libraryEntryId?: string;
  selectors?: ContentEntity[];
  analyzeImage?: Deps["analyzeImage"];
  storePatch?: () => Promise<void>;
}) {
  const selectors = new Map(params.selectors?.map((item) => [item.id, item]));
  const lookups: string[] = [];
  const analyzed: string[] = [];
  const patches: unknown[] = [];
  const logic = new AnnotationEnrichmentLogic({
    storage: {
      annotations: {
        listReferencedContentIds: async () => [...selectors.keys(), "missing"],
      },
      pageInteractions: {
        findLibraryEntryId: async () => params.libraryEntryId ?? null,
        getContentEntityByUserLibraryId: async (id: string) => {
          lookups.push(id);
          return params.annotation ?? null;
        },
        getContentEntitiesByIds: async ([id]: string[]) => {
          const selector = selectors.get(id);
          return selector ? [selector] : [];
        },
        patchContentEntityMetadata: async (patch: unknown) => {
          await params.storePatch?.();
          patches.push(patch);
        },
      },
    } as unknown as Deps["storage"],
    analyzeImage: (input) => {
      analyzed.push(input.path);
      return params.analyzeImage?.(input) ?? Effect.succeed("a slide");
    },
  });
  return { logic, lookups, analyzed, patches };
}

describe("AnnotationEnrichmentLogic", () => {
  it("adds the text of each screenshot that has an image and no text", async () => {
    const { logic, lookups, analyzed, patches } = setup({
      annotation: ANNOTATION,
      libraryEntryId: "library-note",
      selectors: [
        screenshot("one"),
        screenshot("with-text", { text: "known" }),
        screenshot("without-image", { image_id: " " }),
        { id: "page", type: "web" } as ContentEntity,
      ],
    });

    const output = await Effect.runPromise(
      logic.enrich({
        entityId: "note",
        userId: "me",
        waitForEnrichment: true,
      }),
    );

    expect(lookups).toEqual(["library-note"]);
    expect(analyzed).toEqual(["me/image-one"]);
    expect(patches).toEqual([
      { contentEntityId: "one", patch: { text: "a slide" } },
    ]);
    expect(output).toMatchObject({
      success: true,
      updated: true,
      entity: { id: "note", type: "annotation" },
    });
  });

  it("continues with the next screenshot after a failure", async () => {
    const { logic, patches } = setup({
      annotation: ANNOTATION,
      selectors: [screenshot("one"), screenshot("two"), screenshot("three")],
      analyzeImage: ({ path }) =>
        path.endsWith("one")
          ? Effect.fail(new Error("No image"))
          : Effect.succeed(path.endsWith("two") ? undefined : "a chart"),
    });

    const output = await withExpectedConsoleCalls({
      expectations: [
        {
          method: "warn",
          messageStartsWith: "[enrichAnnotationContent] Failed to analyze",
          minCalls: 1,
          maxCalls: 1,
        },
      ],
      run: () =>
        Effect.runPromise(logic.enrich({ entityId: "note", userId: "me" })),
    });

    expect(patches).toEqual([
      { contentEntityId: "three", patch: { text: "a chart" } },
    ]);
    expect(output.updated).toBe(true);
    expect(output).not.toHaveProperty("entity");
  });

  it("does nothing for content that is not an annotation", async () => {
    const { logic, lookups, analyzed } = setup({
      annotation: { id: "note", type: "web" } as ContentEntity,
      selectors: [screenshot("one")],
    });

    expect(
      await Effect.runPromise(logic.enrich({ entityId: "note", userId: "me" })),
    ).toEqual({
      success: true,
      updated: false,
      message: "No-op: annotation not found",
    });
    expect(lookups).toEqual(["note"]);
    expect(analyzed).toEqual([]);
  });

  it("ends the open image request of a stop and reads no other image", async () => {
    const stop = new AbortController();
    let isEnded = false;
    const { logic, analyzed, patches } = setup({
      annotation: ANNOTATION,
      selectors: [screenshot("one"), screenshot("two")],
      analyzeImage: () =>
        Effect.sync(() => stop.abort()).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Effect.sync(() => (isEnded = true))),
        ),
    });

    await expect(
      runBoundaryEffect(logic.enrich({ entityId: "note", userId: "me" }), {
        signal: stop.signal,
      }),
    ).rejects.toThrow("Request cancelled");

    expect(isEnded).toBe(true);
    expect(analyzed).toEqual(["me/image-one"]);
    expect(patches).toEqual([]);
  });

  it("stores the text that it has when a stop arrives", async () => {
    const stop = new AbortController();
    const { logic, analyzed, patches } = setup({
      annotation: ANNOTATION,
      selectors: [screenshot("one"), screenshot("two")],
      storePatch: async () => {
        stop.abort();
        await new Promise((resolve) => setImmediate(resolve));
      },
    });

    await expect(
      runBoundaryEffect(logic.enrich({ entityId: "note", userId: "me" }), {
        signal: stop.signal,
      }),
    ).rejects.toThrow("Request cancelled");

    expect(analyzed).toEqual(["me/image-one"]);
    expect(patches).toHaveLength(1);
  });

  it("stores the text after one lost write, without a second analysis", async () => {
    let writes = 0;
    const { logic, analyzed, patches } = setup({
      annotation: ANNOTATION,
      selectors: [screenshot("one")],
      storePatch: async () => {
        writes += 1;
        if (writes === 1) throw new TypeError("fetch failed");
      },
    });

    const output = await Effect.runPromise(
      logic.enrich({ entityId: "note", userId: "me" }),
    );

    expect(output.updated).toBe(true);
    expect(analyzed).toEqual(["me/image-one"]);
    expect(patches).toHaveLength(1);
  });
});
