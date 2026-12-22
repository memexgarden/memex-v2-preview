// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PromptTemplate } from "@app/common/features/prompt-templates/storage/types";
import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/types";
import { createProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/types";
import { MAX_KEY } from "@app/common/features/core/utils/item-ordering";
import { toastManager } from "@/features/core/ui/coss/toast";
import {
  ids,
  reportedContexts,
  setupTemplates,
  template,
} from "./test-prompt-templates-logic";

vi.mock("@/features/core/ui/coss/toast", () => ({
  toastManager: { add: vi.fn() },
}));

const toasts = () =>
  vi.mocked(toastManager.add).mock.calls.map(([toast]) => toast.title);

afterEach(() => vi.mocked(toastManager.add).mockClear());

const DEFAULTS = [
  { title: "One", promptText: "1", icon: "1", model: null },
  {
    title: "Two",
    promptText: "2",
    icon: "2",
    model: null,
    category: "Cat",
    isFavorite: false,
    thinkingLevel: "high",
  },
];

describe("PromptTemplatesLogic load", () => {
  it("sorts the stored templates and gives the first one as the default", async () => {
    const onDefaultTemplateChange = vi.fn();
    const { logic, promptTemplates } = await setupTemplates({
      inputs: {
        onDefaultTemplateChange,
        promptTemplateCollectionId: "highlights",
      },
    });
    expect(ids(logic.getOrderedTemplates(logic.state))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(onDefaultTemplateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "a" }),
    );
    expect(promptTemplates.getPromptTemplates).toHaveBeenCalledWith({
      collectionId: "highlights",
    });
    expect(promptTemplates.syncPromptTemplates).toHaveBeenCalledWith({
      collectionId: "highlights",
    });
  });

  it("builds the default templates when nothing is stored", async () => {
    const { logic, promptTemplates } = await setupTemplates({
      stored: null,
      inputs: { promptTemplateDefaults: DEFAULTS },
    });
    const [one, two] = logic.state.templates;
    expect(one).toEqual({
      ...DEFAULTS[0],
      id: "default-1",
      collectionId: "aiChat",
      promptContent: undefined,
      orderPos: expect.any(Number),
    });
    expect(two).toMatchObject({
      id: "default-2",
      category: "Cat",
      isFavorite: false,
      thinkingLevel: "high",
    });
    expect(two.orderPos).toBeGreaterThan(one.orderPos);
    expect(promptTemplates.syncPromptTemplates).not.toHaveBeenCalled();
  });

  it("does not replace a write of the user with an older sync", async () => {
    const { logic, promptTemplates } = await setupTemplates({ stored: [] });
    const sync = Promise.withResolvers<PromptTemplate[]>();
    promptTemplates.getPromptTemplates.mockResolvedValue([template("a", 1)]);
    promptTemplates.syncPromptTemplates.mockReturnValue(sync.promise);
    await logic.cleanup();
    await logic.initialize();
    await logic.toggleTemplateFavorite("a");
    sync.resolve([template("old", 1)]);
    await vi.waitFor(() =>
      expect(logic.state.templatesSyncState).toBe("success"),
    );
    expect(logic.state.templates).toEqual([
      expect.objectContaining({ id: "a", isFavorite: true }),
    ]);
  });

  it("reports a failed refresh with a message", async () => {
    const { logic, promptTemplates, captureError } = await setupTemplates();
    promptTemplates.syncPromptTemplates.mockRejectedValue(new Error("offline"));
    await logic.cleanup();
    await logic.initialize();
    await vi.waitFor(() =>
      expect(logic.state.templatesSyncState).toBe("error"),
    );
    expect(reportedContexts(captureError)).toEqual([
      "prompt-templates:sync-templates",
    ]);
    expect(toasts()).toEqual(["Could not refresh prompt templates"]);
    expect(ids(logic.state.templates)).toEqual(["a", "b", "c"]);
  });
});

describe("PromptTemplatesLogic writes", () => {
  it("starts no second write while a save or a delete runs", async () => {
    const { logic, promptTemplates } = await setupTemplates();
    const pending = Promise.withResolvers<"saved">();
    promptTemplates.savePromptTemplate.mockReturnValue(pending.promise);

    const save = logic.toggleTemplateFavorite("a");
    await logic.deleteTemplate("b");
    expect(promptTemplates.deletePromptTemplate).not.toHaveBeenCalled();
    pending.resolve("saved");
    await save;
    promptTemplates.savePromptTemplate.mockClear();

    const secondPending = Promise.withResolvers<"saved">();
    promptTemplates.deletePromptTemplate.mockReturnValue(secondPending.promise);
    const deletion = logic.deleteTemplate("b");
    await logic.toggleTemplateFavorite("c");
    expect(promptTemplates.savePromptTemplate).not.toHaveBeenCalled();
    secondPending.resolve("saved");
    await deletion;
    expect(ids(logic.state.templates)).toEqual(["a", "c"]);
  });

  it("creates a template after the last one", async () => {
    const { logic, promptTemplates } = await setupTemplates();
    const created = await logic.createTemplate({
      title: "New",
      promptText: "Hello",
      category: "Cat",
    });
    expect(created).toMatchObject({
      title: "New",
      promptText: "Hello",
      icon: "🧠",
      category: "Cat",
      collectionId: "aiChat",
    });
    expect(created.promptContent).toBeDefined();
    expect(created.orderPos).toBeGreaterThan(3000);
    const [[saved]] = promptTemplates.savePromptTemplate.mock.calls;
    expect(ids(saved)).toEqual(["a", "b", "c", created.id]);
  });

  it("gives default templates a stored ID at the first save", async () => {
    const { logic, promptTemplates } = await setupTemplates({
      stored: null,
      inputs: { promptTemplateDefaults: DEFAULTS },
    });
    await logic.toggleTemplateFavorite("default-2");
    const [[saved]] = promptTemplates.savePromptTemplate.mock.calls;
    expect(saved.map(({ title }) => title)).toEqual(["One", "Two"]);
    expect(saved[1].isFavorite).toBe(true);
    for (const { id } of saved) expect(id).not.toMatch(/^default-/);
    expect(logic.state.templates).toEqual(saved);
  });

  it("puts the old list back when a save fails", async () => {
    const { logic, promptTemplates, captureError } = await setupTemplates();
    promptTemplates.savePromptTemplate.mockRejectedValue(new Error("offline"));
    const saving = logic.toggleTemplateFavorite("a");
    expect(logic.state.templates[0].isFavorite).toBe(true);
    await saving;
    expect(logic.state.templates[0].isFavorite).toBeUndefined();
    expect(reportedContexts(captureError)).toEqual([
      "prompt-templates:save-templates",
    ]);
    expect(toasts()).toEqual(["Could not save prompt templates"]);
  });

  it("tells when only the local mirror did not refresh", async () => {
    const { logic, promptTemplates } = await setupTemplates();
    promptTemplates.savePromptTemplate.mockResolvedValue("sync-failed");
    await logic.toggleTemplateFavorite("a");
    promptTemplates.deletePromptTemplate.mockResolvedValue("sync-failed");
    await logic.deleteTemplate("b");
    expect(toasts()).toEqual([
      "Change saved. Could not refresh the local prompt templates.",
      "Change saved. Could not refresh the local prompt templates.",
    ]);
  });

  it("deletes a template and closes its editor", async () => {
    const { logic, promptTemplates } = await setupTemplates();
    logic.openEditor(logic.state.templates[1], null);
    await logic.deleteEditingTemplate();
    expect(promptTemplates.deletePromptTemplate).toHaveBeenCalledWith("b", {
      collectionId: "aiChat",
    });
    expect(ids(logic.state.templates)).toEqual(["a", "c"]);
    expect(logic.state.editingId).toBeNull();
  });

  it("saves the other templates when a default template is deleted", async () => {
    const { logic, promptTemplates } = await setupTemplates({
      stored: null,
      inputs: { promptTemplateDefaults: DEFAULTS },
    });
    await logic.deleteTemplate("default-1");
    const [[saved]] = promptTemplates.savePromptTemplate.mock.calls;
    expect(saved.map(({ title }) => title)).toEqual(["Two"]);
    expect(promptTemplates.deletePromptTemplate).not.toHaveBeenCalled();
  });

  it("stores and then deletes the only default template, also after cleanup", async () => {
    const { logic, promptTemplates } = await setupTemplates({
      stored: null,
      inputs: { promptTemplateDefaults: DEFAULTS.slice(0, 1) },
    });
    const save = Promise.withResolvers<"saved">();
    promptTemplates.savePromptTemplate.mockReturnValue(save.promise);
    const deleting = logic.deleteTemplate("default-1");
    await logic.cleanup();
    save.resolve("saved");
    await deleting;
    await vi.waitFor(() =>
      expect(promptTemplates.deletePromptTemplate).toHaveBeenCalledOnce(),
    );
    const [[[persisted]]] = promptTemplates.savePromptTemplate.mock.calls;
    expect(promptTemplates.deletePromptTemplate).toHaveBeenCalledWith(
      persisted.id,
      { collectionId: "aiChat" },
    );
  });

  it("keeps the stored copy when the delete of the only default fails", async () => {
    const { logic, promptTemplates, captureError } = await setupTemplates({
      stored: null,
      inputs: { promptTemplateDefaults: DEFAULTS.slice(0, 1) },
    });
    promptTemplates.deletePromptTemplate.mockRejectedValue(
      new Error("offline"),
    );
    logic.openEditor(logic.state.templates[0], null);
    await logic.deleteTemplate("default-1");
    const [[[persisted]]] = promptTemplates.savePromptTemplate.mock.calls;
    expect(ids(logic.state.templates)).toEqual([persisted.id]);
    expect(logic.state.editingId).toBe(persisted.id);
    expect(reportedContexts(captureError)).toEqual([
      "prompt-templates:delete-template",
    ]);
    expect(toasts()).toEqual(["Could not delete prompt template"]);
  });

  it("reports a failed write after cleanup without a message", async () => {
    const { logic, promptTemplates, captureError } = await setupTemplates();
    const save = Promise.withResolvers<"saved">();
    promptTemplates.savePromptTemplate.mockReturnValue(save.promise);
    void logic.toggleTemplateFavorite("a");
    await logic.cleanup();
    save.reject(new Error("offline"));
    await vi.waitFor(() =>
      expect(reportedContexts(captureError)).toEqual([
        "prompt-templates:save-templates",
      ]),
    );
    expect(toasts()).toEqual([]);
  });

  it("moves a template by one place and stays in the list", async () => {
    const { logic } = await setupTemplates();
    await logic.moveTemplate("a", "down");
    expect(ids(logic.getOrderedTemplates(logic.state))).toEqual([
      "b",
      "a",
      "c",
    ]);
    await logic.moveTemplate("b", "up");
    await logic.reorderTemplate("b", Number.NaN);
    expect(ids(logic.getOrderedTemplates(logic.state))).toEqual([
      "a",
      "c",
      "b",
    ]);
  });

  it("spaces the list again when no order key is free", async () => {
    const { logic } = await setupTemplates({
      stored: [template("a", 1), template("b", 2), template("c", MAX_KEY)],
    });
    await logic.reorderTemplate("c", 1);
    expect(ids(logic.getOrderedTemplates(logic.state))).toEqual([
      "a",
      "c",
      "b",
    ]);
    const orders = logic.state.templates.map(({ orderPos }) => orderPos);
    expect(new Set(orders).size).toBe(3);
  });
});

describe("PromptTemplatesLogic editor", () => {
  it("saves a new template from its draft and closes the editor", async () => {
    const { logic, promptTemplates } = await setupTemplates();
    await logic.addTemplateAndOpenEditor(null);
    expect(logic.isEditingExistingTemplate()).toBe(false);
    expect(logic.getEditingTemplate()).toMatchObject({
      id: logic.state.editingId,
      title: "New prompt",
      promptText: "",
    });
    logic.updateDraft({ title: "Mine", thinkingLevel: "high" });
    await logic.saveEditingTemplate();
    const saved = promptTemplates.savePromptTemplate.mock.calls[0][0].at(-1);
    expect(saved).toMatchObject({ title: "Mine", thinkingLevel: "high" });
    expect(logic.state.editingId).toBeNull();
  });

  it("keeps the editor open when the save fails", async () => {
    const { logic, promptTemplates } = await setupTemplates();
    promptTemplates.savePromptTemplate.mockRejectedValue(new Error("offline"));
    logic.openEditor(logic.state.templates[0], null);
    logic.updateDraft({ title: "Changed" });
    await logic.saveEditingTemplate();
    expect(logic.state).toMatchObject({
      editingId: "a",
      saveEditingState: "error",
      saveEditingError: "Could not save prompt template",
    });
  });

  it("stores no model for the chat model, and no level for the default level", async () => {
    const { logic } = await setupTemplates();
    logic.openEditor(logic.state.templates[0], null);
    const model = createProviderRuntimeModelSelectionValue("codex", "gpt");
    logic.updateDraftModel(model, { name: " GPT " } as never);
    expect(logic.state.draft?.model).toEqual({ id: model, name: "GPT" });
    expect(logic.getDraftModelSelectionValue(logic.state)).toBe(model);
    logic.updateDraft({ model: { id: "old/model", name: "Old" } });
    expect(logic.getDraftModelSelectionValue(logic.state)).toBe(
      createProviderRuntimeModelSelectionValue("openrouter", "old/model"),
    );
    logic.updateDraftModel(AI_CHAT_AUTO_MODEL_ID, undefined);
    expect(logic.state.draft?.model).toBeNull();
    expect(logic.getDraftModelSelectionValue(logic.state)).toBe(
      AI_CHAT_AUTO_MODEL_ID,
    );

    const level = logic.getPromptTemplateDefaultThinkingLevel({
      settings: undefined,
    });
    logic.updateDraft({ thinkingLevel: "x" as never });
    logic.updateDraftThinkingLevel(level);
    expect(logic.state.draft?.thinkingLevel).toBeNull();
  });
});
