import { expect, it, onTestFinished, vi } from "vitest";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import type { SaveContentInput } from "@app/common/features/page-interactions/handlers/types";
import { AnnotationHighlightingService } from "@/features/annotations/services/annotation-highlighting-service";
import { HighlightDom } from "@/features/annotations/utils/highlight-dom";
import {
  buildTestEntitlements,
  setupContentScriptLogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { highlightPassages } from "./content-script-highlight-passages";

const PAGE_URL = "https://en.wikipedia.org/wiki/Memex";
const FIRST = "a hypothetical electromechanical device";
const SECOND = "compress and store all of their books";

/** The content script with the real background. Only the server functions are doubles. */
async function setup() {
  const { cloud, modules, firstUser } = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
  });
  const { logic, services } = await setupContentScriptLogicTest({
    url: PAGE_URL,
    modules,
    user: firstUser,
  });
  const page = window as unknown as Record<string, unknown>;
  for (const name of ["Element", "Node", "NodeFilter", "Range", "Selection"]) {
    vi.stubGlobal(name, page[name]);
  }
  document.body.innerHTML = `<p>A memex is ${FIRST} for interacting with microform documents. Individuals would ${SECOND}.</p>`;
  const dom = new HighlightDom({ document }, new CryptoService(crypto));
  const renderer = new AnnotationHighlightingService({
    dom,
    logger: services.logger,
  });
  Object.assign(services.annotations, {
    renderHighlights: renderer.renderHighlights.bind(renderer),
    createHighlightSelector: renderer.createHighlightSelector.bind(renderer),
  });
  const requests: SaveContentInput["data"][] = [];
  const answers: PromiseWithResolvers<void>[] = [];
  onTestFinished(() => answers.forEach((answer) => answer.resolve()));
  cloud.setMockResponse(
    "save-content-entity",
    async ({ data }: SaveContentInput) => {
      const answer = Promise.withResolvers<void>();
      requests.push(data);
      answers.push(answer);
      await answer.promise;
      return { entity: data, entities: [data], isNew: true };
    },
  );
  return {
    logic,
    answers,
    savedQuotes: () =>
      requests.map((data) => "quote" in data && String(data.quote)),
    highlight: (...quotes: string[]) =>
      highlightPassages({
        passages: quotes.map((exact) => ({ exact })),
        addHighlight: (range) =>
          logic.plugins.highlightAnchoring.addHighlight(range, true),
        globalLogic: logic,
      }),
  };
}

it("saves the found passages one after the other", async () => {
  const { logic, answers, savedQuotes, highlight } = await setup();
  const done = highlight(FIRST, "words that are not on this page", SECOND);
  await expect.poll(savedQuotes).toEqual([FIRST]);
  answers[0].resolve();
  await expect.poll(savedQuotes).toEqual([FIRST, SECOND]);
  answers[1].resolve();

  const results = await done;
  expect(results).toMatchObject([
    { exact: FIRST, status: "highlighted" },
    { exact: "words that are not on this page", status: "not-found" },
    { exact: SECOND, status: "highlighted" },
  ]);
  for (const result of results) {
    if (result.status !== "highlighted") continue;
    expect(logic.state.contentEntities[result.selectorId!]).toMatchObject({
      quote: result.exact,
      unsaved: false,
    });
  }
}, 30_000);

it("gives the agent a failed save and starts no later save", async () => {
  const { answers, savedQuotes, highlight } = await setup();
  const done = highlight(FIRST, SECOND);
  await expect.poll(savedQuotes).toEqual([FIRST]);
  answers[0].reject(new Error("Not saved"));

  await expect(done).rejects.toThrow("Not saved");
  expect(savedQuotes()).toEqual([FIRST]);
}, 30_000);
