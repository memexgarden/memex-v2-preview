// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { highlightPassages } from "./content-script-highlight-passages";

type Selector = NonNullable<
  Awaited<ReturnType<Parameters<typeof highlightPassages>[0]["addHighlight"]>>
>;

function setup() {
  document.body.textContent = "First quote. Second quote. Third quote.";
  const steps: string[] = [];
  const highlight = (passages: { exact: string }[], failOn?: string) =>
    highlightPassages({
      passages,
      addHighlight: async (range) => {
        steps.push(`add ${range}`);
        return { id: `local ${range}` } as Selector;
      },
      globalLogic: {
        addContentEntitiesToCache: () => undefined,
        saveUnsavedContentEntity: async ({ id }) => {
          steps.push(`save ${id}`);
          if (id === failOn) throw new Error("Not saved");
          return { id: id.replace("local", "saved") } as Selector;
        },
      },
    });
  return { steps, highlight };
}

it("saves the passages one after the other and names those not found", async () => {
  const { steps, highlight } = setup();
  const result = await highlight([
    { exact: "First quote" },
    { exact: "Not on this page" },
    { exact: "Second quote" },
  ]);

  expect(result).toEqual([
    {
      exact: "First quote",
      selectorId: "saved First quote",
      status: "highlighted",
    },
    { exact: "Not on this page", status: "not-found" },
    {
      exact: "Second quote",
      selectorId: "saved Second quote",
      status: "highlighted",
    },
  ]);
  expect(steps).toEqual([
    "add First quote",
    "save local First quote",
    "add Second quote",
    "save local Second quote",
  ]);
});

it("gives the agent the error of a save and starts no later save", async () => {
  const { steps, highlight } = setup();
  await expect(
    highlight(
      [{ exact: "First quote" }, { exact: "Second quote" }],
      "local First quote",
    ),
  ).rejects.toThrow("Not saved");
  expect(steps).toEqual(["add First quote", "save local First quote"]);
});
