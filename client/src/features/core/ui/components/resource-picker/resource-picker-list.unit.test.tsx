// @vitest-environment happy-dom
import { act } from "react";
import { toastManager } from "@/features/core/ui/coss/toast";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
import {
  ResourcePickerList,
  type ResourcePickerListProps,
  type ResourcePickerRow,
} from ".";

const report = vi.hoisted(() => vi.fn());

vi.mock("@/features/core/live/ui/context-provider", () => {
  const context = {
    bgModules: { errorHandling: { events: { emitDetached: report } } },
    services: { runtimeConfig: { mediaBaseUrl: "https://media.test" } },
  };
  return { useUIContext: () => context };
});
vi.mock("@/features/image-support/ui/use-resolved-image-candidate", () => ({
  useResolvedImageCandidateWithBgModules: () => ({ resolvedSrc: undefined }),
}));

type App = Parameters<typeof FrontendAppProvider>[0]["app"];

const VIEWPORT = new DOMRect(0, 0, 300, 400);
const ROW_HEIGHT = 40;

/** The list renders its rows only when the scroll element has a size. */
async function render(props: Partial<ResourcePickerListProps>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // The virtualizer measures each row with offsetHeight.
  const rowHeight = vi
    .spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockReturnValue(ROW_HEIGHT);
  const container = document.createElement("div");
  container.style.overflowY = "auto";
  container.getBoundingClientRect = () => VIEWPORT;
  Object.defineProperties(container, {
    offsetWidth: { value: VIEWPORT.width },
    offsetHeight: { value: VIEWPORT.height },
  });
  document.body.append(container);
  const root = createRoot(container);
  const close = () => act(async () => root.render(null));
  onTestFinished(async () => {
    await act(async () => root.unmount());
    container.remove();
    rowHeight.mockRestore();
    vi.unstubAllGlobals();
  });
  const update = (next: Partial<ResourcePickerListProps>) =>
    act(async () =>
      root.render(
        <FrontendAppProvider
          app={{ services: { logger: console } } as unknown as App}
        >
          <ResourcePickerList rows={[]} mode="filter" {...next} />
        </FrontendAppProvider>,
      ),
    );
  await update(props);
  const rowElement = (rowId: string) => {
    const element = container.querySelector<HTMLElement>(
      `[data-resource-picker-row-id="${rowId}"]`,
    );
    if (!element) throw new Error(`No row ${rowId}`);
    return element;
  };
  const rowIds = () =>
    Array.from(
      container.querySelectorAll<HTMLElement>("[data-resource-picker-row-id]"),
      (element) => element.dataset.resourcePickerRowId,
    );
  return { container, update, rowElement, rowIds, close };
}

function row(
  rowId: string,
  extra: Partial<ResourcePickerRow> = {},
): ResourcePickerRow {
  return { id: rowId, rowId, type: "tag", title: `Title ${rowId}`, ...extra };
}

const button = (element: HTMLElement, label: string) => {
  const found = Array.from(element.querySelectorAll("button")).find(
    (candidate) => candidate.getAttribute("aria-label") === label,
  );
  if (!found) throw new Error(`No button ${label}`);
  return found;
};

describe("ResourcePickerList", () => {
  it.each([false, true])(
    "reports a selection failure once (closed: %s)",
    async (closed) => {
      report.mockClear();
      const toast = vi.spyOn(toastManager, "add").mockReturnValue("toast");
      onTestFinished(() => toast.mockRestore());
      const pending = Promise.withResolvers<void>();
      const { rowElement, close } = await render({
        rows: [row("tag")],
        onSelectRow: () => pending.promise,
      });
      await act(async () => rowElement("tag").click());
      if (closed) await close();
      const failure = new Error("Write failed");
      await act(async () => pending.reject(failure));
      expect(report).toHaveBeenCalledExactlyOnceWith({
        type: "captureError",
        error: failure,
        options: {
          context: "resource-picker:select-row",
          errorClass: "yellow",
        },
      });
      if (closed) expect(toast).not.toHaveBeenCalled();
      else
        expect(toast).toHaveBeenCalledExactlyOnceWith({
          type: "error",
          title: "Could not select this item",
        });
    },
  );

  it("renders the rows on screen and keeps pinned rows mounted", async () => {
    const rows = Array.from({ length: 200 }, (_, index) =>
      row(`r${index}`, { active: index === 150 }),
    );
    const { rowIds, rowElement } = await render({ rows });
    expect(rowIds()).toContain("r0");
    expect(rowIds()).toContain("r150");
    expect(rowIds()).not.toContain("r149");
    expect(rowIds().length).toBeLessThan(40);
    expect(rowElement("r0").getAttribute("role")).toBe("treeitem");
  });

  it("filters rows by their text and their tags, and limits the unpinned rows", async () => {
    const rows = [
      row("a"),
      row("b", { type: "view", viewTagRows: [row("t", { title: "Birds" })] }),
      row("c", { pinned: true }),
    ];
    const { rowIds, update } = await render({ rows, query: " BIRDS " });
    expect(rowIds()).toEqual(["b"]);
    await update({ rows, query: "", visibleRowLimit: 1 });
    expect(rowIds()).toEqual(["c", "a"]);
    await update({ rows, query: "none", filterRows: false });
    expect(rowIds()).toEqual(["a", "b", "c"]);
  });

  it("expands a view to its tag rows, one level deeper", async () => {
    const onToggleRowExpansion = vi.fn();
    const rows = [
      row("v", {
        type: "view",
        depth: 1,
        view: { favicon: "🦉" } as never,
        viewTagRows: [row("t")],
      }),
      row("empty", { type: "view" }),
      row("folder", { type: "folder" }),
    ];
    const { rowElement, rowIds } = await render({
      rows,
      onToggleRowExpansion,
    });
    expect(rowIds()).toEqual(["v", "empty", "folder"]);
    expect(rowElement("v").getAttribute("aria-expanded")).toBe("false");
    expect(rowElement("empty").hasAttribute("aria-expanded")).toBe(false);
    expect(rowElement("folder").getAttribute("aria-expanded")).toBe("false");
    expect(rowElement("v").textContent).toContain("🦉Title v");

    const expander = rowElement("v").querySelector<HTMLElement>("button");
    await act(async () => expander?.click());
    expect(rowIds()).toEqual(["v", "t", "empty", "folder"]);
    expect(rowElement("v").getAttribute("aria-expanded")).toBe("true");
    const level = (rowId: string) =>
      Number(rowElement(rowId).getAttribute("aria-level"));
    expect(level("t")).toBe(level("v") + 1);
  });

  it("puts the emoji of a view in the icon slot when the list reserves it", async () => {
    const rows = [
      row("v", { type: "view", view: { favicon: " 🦉 " } as never }),
    ];
    const { rowElement } = await render({ rows, reserveIconSlot: true });
    const emoji = rowElement("v").querySelector("span[aria-hidden='true']");
    expect(emoji?.textContent).toBe("🦉");
    expect(emoji?.className).toBe("");
  });

  it("selects a row, and adds to a folder without a selection", async () => {
    const onSelectRow = vi.fn();
    const onAddFolderChild = vi.fn();
    const rows = [row("f", { type: "folder", title: "Folder" })];
    const { rowElement, update } = await render({
      rows,
      onSelectRow,
      onAddFolderChild,
    });
    await act(async () => rowElement("f").click());
    expect(onSelectRow).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ rowId: "f" }),
      expect.anything(),
    );
    const add = button(rowElement("f"), 'Add to folder "Folder"');
    await act(async () => add.click());
    expect(onAddFolderChild).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ rowId: "f" }),
      add,
    );
    expect(onSelectRow).toHaveBeenCalledOnce();

    await update({ rows, onAddFolderChild, mode: "readonly" });
    expect(
      rowElement("f").querySelector('[aria-label^="Add to folder"]'),
    ).toBeNull();
  });

  it("drags only rows that permit it, in a list that permits it", async () => {
    const onRowDragStart = vi.fn();
    const onRowDrop = vi.fn();
    const rows = [row("a", { allowDrag: true }), row("b")];
    const drag = (element: HTMLElement, type: string) =>
      act(async () =>
        element.dispatchEvent(new Event(type, { bubbles: true })),
      );
    const { rowElement, update } = await render({
      rows,
      onRowDragStart,
      onRowDrop,
    });
    await drag(rowElement("a"), "dragstart");
    await drag(rowElement("a"), "drop");
    expect(onRowDragStart).not.toHaveBeenCalled();
    expect(onRowDrop).not.toHaveBeenCalled();

    await update({
      rows,
      onRowDragStart,
      onRowDrop,
      internalReorderEnabled: true,
    });
    await drag(rowElement("a"), "dragstart");
    await drag(rowElement("b"), "dragstart");
    await drag(rowElement("b"), "drop");
    expect(onRowDragStart.mock.calls.map(([dragged]) => dragged.rowId)).toEqual(
      ["a"],
    );
    expect(onRowDrop).toHaveBeenCalledOnce();
  });

  it("shows a reorder handle that starts a reorder", async () => {
    const onReorderHandlePointerDown = vi.fn();
    const { rowElement } = await render({
      rows: [row("a", { allowReorderHandle: true })],
      internalReorderEnabled: true,
      onReorderHandlePointerDown,
    });
    const handle = button(rowElement("a"), 'Reorder tag "Title a"');
    await act(async () =>
      handle.dispatchEvent(new Event("pointerdown", { bubbles: true })),
    );
    expect(onReorderHandlePointerDown).toHaveBeenCalledOnce();
  });

  it("shows at most three writers of a view, or the row's own content", async () => {
    const grants = ["Ann", "Bob", "Cid", "Dan"].map((name) => ({
      userId: name,
      name,
    }));
    const { rowElement } = await render({
      rows: [
        row("v", { type: "view", writerGrants: grants as never }),
        row("own", { trailingContent: <b>7</b>, leadingIcon: <u>i</u> }),
      ],
    });
    const writers = rowElement("v").querySelector(
      '[aria-label="Write access"]',
    );
    expect(writers?.textContent).toBe("ANBOCI");
    expect(rowElement("own").querySelector("b")?.textContent).toBe("7");
    expect(rowElement("own").querySelector("u")?.textContent).toBe("i");
  });

  it("shows custom content instead of a row, and a text for an empty list", async () => {
    const { container, rowIds, update } = await render({
      rows: [row("a", { customContent: <em>custom</em> })],
    });
    expect(rowIds()).toEqual([]);
    expect(container.querySelector("em")?.textContent).toBe("custom");
    await update({ rows: [], emptyMessage: "Nothing" });
    expect(container.textContent).toBe("Nothing");
  });
});
