// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  ids,
  reportedContexts,
  setupTemplates,
  template,
} from "./test-prompt-templates-logic";

vi.mock("@/features/core/ui/coss/toast", () => ({
  toastManager: { add: vi.fn() },
}));

const ROW_HEIGHT = 20;
const ROW_GAP = 10;

type Setup = Awaited<ReturnType<typeof setupTemplates>>;

/** Rows of 20 px with a gap of 10 px: their centers are at 10, 40 and 70. */
function mountRows(logic: Setup["logic"], rowIds: string[]) {
  const list = document.createElement("div");
  list.style.rowGap = `${ROW_GAP}px`;
  rowIds.forEach((id, index) => {
    const row = document.createElement("div");
    row.dataset.templateId = id;
    row.getBoundingClientRect = () =>
      ({
        top: index * (ROW_HEIGHT + ROW_GAP),
        height: ROW_HEIGHT,
      }) as DOMRect;
    list.append(row);
  });
  document.body.append(list);
  onTestFinished(() => list.remove());
  logic.listRef.current = list;
}

function startDrag(logic: Setup["logic"], templateId: string, clientY: number) {
  const event = { clientY, preventDefault: vi.fn(), stopPropagation: vi.fn() };
  logic.handleTemplateDragStart({
    templateId,
    event,
    visibleTemplates: logic.getFilteredTemplates(logic.state),
  });
  return event;
}

function pointer(type: string, clientY = 0) {
  const event = new PointerEvent(type, { clientY, cancelable: true });
  window.dispatchEvent(event);
  return event;
}

const offsets = (logic: Setup["logic"]) =>
  ["a", "b", "c"].map((id) => logic.getTemplateRowOffset(id, logic.state));

describe("PromptTemplatesLogic drag", () => {
  it("moves the other rows during a drag and saves the new place", async () => {
    const { logic, promptTemplates } = await setupTemplates();
    mountRows(logic, ["a", "b", "c"]);
    expect(startDrag(logic, "a", 10).preventDefault).toHaveBeenCalled();
    expect(offsets(logic)).toEqual([0, 0, 0]);
    expect(pointer("pointermove", 45).defaultPrevented).toBe(true);
    expect(logic.state.dragTargetIndex).toBe(1);
    expect(offsets(logic)).toEqual([35, -30, 0]);
    pointer("pointerup");
    expect(logic.state).toMatchObject({
      draggingTemplateId: null,
      dragLayout: null,
    });
    await vi.waitFor(() =>
      expect(ids(logic.getOrderedTemplates(logic.state))).toEqual([
        "b",
        "a",
        "c",
      ]),
    );
    expect(promptTemplates.savePromptTemplate).toHaveBeenCalledOnce();
    pointer("pointermove", 100);
    expect(logic.state.dragActiveOffset).toBe(0);
  });

  it("moves the rows down for a drag up", async () => {
    const { logic } = await setupTemplates();
    mountRows(logic, ["a", "b", "c"]);
    startDrag(logic, "c", 70);
    pointer("pointermove", 5);
    expect(offsets(logic)).toEqual([30, 30, -65]);
  });

  it("saves nothing when the drag is cancelled, or stopped by cleanup", async () => {
    const { logic, promptTemplates } = await setupTemplates();
    mountRows(logic, ["a", "b", "c"]);
    startDrag(logic, "a", 10);
    pointer("pointermove", 45);
    pointer("pointercancel");
    expect(logic.state.dragLayout).toBeNull();

    startDrag(logic, "a", 10);
    pointer("pointermove", 45);
    await logic.cleanup();
    await logic.initialize();
    pointer("pointerup");
    expect(promptTemplates.savePromptTemplate).not.toHaveBeenCalled();
  });

  it("puts the rows back when the save of a drag fails", async () => {
    const { logic, promptTemplates, captureError } = await setupTemplates();
    mountRows(logic, ["a", "b", "c"]);
    promptTemplates.savePromptTemplate.mockRejectedValue(new Error("offline"));
    startDrag(logic, "a", 10);
    pointer("pointermove", 45);
    pointer("pointerup");
    await vi.waitFor(() =>
      expect(reportedContexts(captureError)).toEqual([
        "prompt-templates:save-templates",
      ]),
    );
    expect(ids(logic.getOrderedTemplates(logic.state))).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("uses only the rows that the search shows", async () => {
    const { logic } = await setupTemplates();
    mountRows(logic, ["a", "b", "c"]);
    logic.setTemplateSearchQuery("title b");
    startDrag(logic, "b", 10);
    expect(logic.state.draggingTemplateId).toBeNull();
  });
});

describe("PromptTemplatesLogic groups and search", () => {
  it("puts the favorites first and groups the others by category", async () => {
    const { logic } = await setupTemplates({
      stored: [
        template("a", 1, { category: " Work " }),
        template("b", 2, { isFavorite: true, category: "Work" }),
        template("c", 3),
        template("d", 4, { category: "Work" }),
      ],
    });
    const groups = (pickerMode: boolean) =>
      logic
        .getGroupedTemplates(pickerMode)
        .map(({ title, templates }) => [title, ids(templates)]);
    expect(groups(false)).toEqual([["", ["a", "b", "c", "d"]]]);
    expect(groups(true)).toEqual([
      ["Favorites", ["b"]],
      ["Work", ["a", "d"]],
      ["General", ["c"]],
    ]);
    logic.setTemplateSearchQuery(" WORK ");
    expect(ids(logic.getFilteredTemplates(logic.state))).toEqual([
      "a",
      "b",
      "d",
    ]);
  });

  it("closes an empty footer search at a click outside it, until cleanup", async () => {
    const { logic } = await setupTemplates({
      inputs: { showPickerFooter: true, showTemplateSearch: true },
    });
    const search = document.createElement("div");
    const outside = document.createElement("div");
    document.body.append(search, outside);
    onTestFinished(() => {
      search.remove();
      outside.remove();
    });
    logic.pickerFooterSearchRef.current = search;
    const click = (target: HTMLElement) =>
      target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));

    click(search);
    expect(logic.state.isTemplateSearchVisible).toBe(true);
    logic.setTemplateSearchQuery("query");
    click(outside);
    expect(logic.state.isTemplateSearchVisible).toBe(true);
    logic.setTemplateSearchQuery("");
    click(outside);
    expect(logic.state.isTemplateSearchVisible).toBe(false);

    logic.setTemplateSearchVisible(true);
    const remove = vi.spyOn(document, "removeEventListener");
    onTestFinished(() => remove.mockRestore());
    await logic.cleanup();
    expect(remove).toHaveBeenCalledWith("pointerdown", expect.any(Function));
  });
});
