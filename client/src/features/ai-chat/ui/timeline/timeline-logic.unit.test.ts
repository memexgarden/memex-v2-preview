// @vitest-environment happy-dom
import { expect, it, onTestFinished } from "vitest";
import { TimelineLogic } from "./timeline-logic";

/** A timeline that shows one reply, which the reader can select text in. */
async function setup() {
  const viewport = document.createElement("div");
  viewport.innerHTML =
    '<div data-assistant-citation-source="2"><p>First sentence.</p><p>Second sentence.</p></div>';
  document.body.append(viewport);
  const quotes: { text: string; reply: PromiseWithResolvers<void> }[] = [];
  const logic = new TimelineLogic({
    bgModules: { errorHandling: { events: { emitDetached: () => {} } } },
    initialInputs: {
      threadLoadState: "success",
      rows: [],
      canQuote: true,
      onQuote: (_messageId: number, text: string) => {
        const reply = Promise.withResolvers<void>();
        quotes.push({ text, reply });
        return reply.promise;
      },
    },
  } as unknown as ConstructorParameters<typeof TimelineLogic>[0]);
  await logic.initialize();
  logic.setViewport(viewport);
  onTestFinished(async () => {
    await logic.cleanup();
    viewport.remove();
  });
  return {
    logic,
    quotes,
    select: (index: number) => {
      const selection = document.getSelection()!;
      selection.selectAllChildren(viewport.querySelectorAll("p")[index]);
      logic.captureSelection();
    },
  };
}

it("keeps text that the reader selects while an earlier quote is added", async () => {
  const { logic, quotes, select } = await setup();
  select(0);
  const quoting = logic.citeSelection();
  select(1);
  quotes[0].reply.resolve();
  await quoting;

  expect(quotes.map(({ text }) => text)).toEqual(["First sentence."]);
  expect(logic.state.quote?.text).toBe("Second sentence.");
  expect(logic.state.quotePending).toBe(false);
});

it("clears the selection after its quote is added", async () => {
  const { logic, quotes, select } = await setup();
  select(0);
  const quoting = logic.citeSelection();
  quotes[0].reply.resolve();
  await quoting;

  expect(logic.state.quote).toBeNull();
});

it("keeps the selection and shows the error of a failed quote", async () => {
  const { logic, quotes, select } = await setup();
  select(0);
  const quoting = logic.citeSelection();
  quotes[0].reply.reject(new Error("The reply editor is not ready"));
  await quoting;

  expect(logic.state).toMatchObject({
    error: "The reply editor is not ready",
    quote: { text: "First sentence." },
    quotePending: false,
  });
});
