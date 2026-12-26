// @vitest-environment happy-dom
import { Editor } from "@tiptap/react";
import { describe, expect, it, onTestFinished } from "vitest";
import { MemexEditorLogic } from "@/features/editor/ui/memex-editor-logic";
import { setupGlobalUILogicTest } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import type { MemexEditorRef } from "@/features/editor/types";
import { SearchContentResultCardViewLogic } from "./search-content-result-card-view-logic";

const content: JSONContent = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "note" }] }],
};

const mount = async () => {
  const events: unknown[] = [];
  const inputs = {
    contentEntityId: "note",
    isAnnotation: true,
    isInitialEditTarget: false,
    initialEditKey: null as string | null,
    canEditAnnotation: true,
    isEditingAnnotation: false,
  };
  const logic = new SearchContentResultCardViewLogic({
    openAnnotationEditor: () => events.push("open"),
    saveAnnotation: async (saved, options) => {
      events.push({ saved, options });
    },
    bgModules: {} as never,
    initialInputs: inputs,
  });
  await logic.initialize();
  const editor = (isEmpty = false) =>
    ({
      getEditorJSONState: () => content,
      isEmpty: () => isEmpty,
      confirmEdit: () => events.push("confirm"),
    }) as unknown as MemexEditorRef;
  return { logic, inputs, events, editor };
};

describe("SearchContentResultCardViewLogic", () => {
  it.each(["current", "replaced"] as const)(
    "focuses only the current editor after readiness (%s)",
    async (target) => {
      const { globalLogic, services, bgModules } =
        await setupGlobalUILogicTest();
      const { logic } = await mount();
      const createEditor = (editorId: string) =>
        new MemexEditorLogic({
          services,
          globalLogic,
          bgModules,
          initialInputs: {
            events: globalLogic.events,
            commandActions: globalLogic,
            editorId,
            content,
            editable: true,
            context: "notes",
            onConfirm: () => {},
            onCancel: () => {},
          },
        });
      const pending = createEditor("pending");
      await pending.initialize();
      const ref = pending.getEditorRef();
      const editorRef = { current: ref };
      logic.startEditingAnnotation();
      logic.setAnnotationEditorRef({ editor: ref, editorRef });
      expect(ref.isReady()).toBe(false);
      if (target === "replaced") {
        const replacement = createEditor("replacement");
        onTestFinished(() => replacement.cleanup());
        logic.setAnnotationEditorRef({
          editor: replacement.getEditorRef(),
          editorRef,
        });
      }
      const wrapper = document.createElement("div");
      document.body.append(wrapper);
      pending.setEditorWrapper(wrapper);
      const editor = new Editor({
        ...pending.getEditorOptions(),
        element: wrapper,
      });
      onTestFinished(async () => {
        await logic.cleanup();
        await pending.cleanup();
        editor.destroy();
        wrapper.remove();
      });
      await expect
        .poll(() => logic.state.focusAnnotationEditorState)
        .toBe("success");
      expect(ref.isFocused()).toBe(target === "current");
      if (target === "current") {
        expect(editor.state.selection.from).toBe(
          editor.state.doc.content.size - 1,
        );
      }
    },
  );

  it("opens the editor once for each edit that a parent requests", async () => {
    const { logic, inputs, events } = await mount();
    const requested = {
      ...inputs,
      isInitialEditTarget: true,
      initialEditKey: "1",
    };
    logic.receiveInputs(requested);
    logic.receiveInputs({ ...requested, isEditingAnnotation: true });
    logic.receiveInputs({ ...requested });
    expect(events).toEqual(["open"]);
    logic.receiveInputs({ ...requested, initialEditKey: "2" });
    expect(events).toEqual(["open", "open"]);
  });

  it("confirms the edit, keeps the card expanded and saves the content", async () => {
    const { logic, events, editor } = await mount();
    await logic.saveEditedAnnotation(editor(), { saveAsPrivate: true });
    expect(events).toEqual([
      "confirm",
      { saved: content, options: { saveAsPrivate: true } },
    ]);
    expect(logic.state.shouldKeepSavedAnnotationExpanded).toBe(true);
  });

  it("does not save an empty note or another kind of card", async () => {
    const { logic, inputs, events, editor } = await mount();
    await logic.saveEditedAnnotation(editor(true));
    await logic.saveEditedAnnotation(null);
    logic.receiveInputs({ ...inputs, isAnnotation: false });
    await logic.saveEditedAnnotation(editor());
    logic.startEditingAnnotation();
    expect(events).toEqual([]);
  });
});
