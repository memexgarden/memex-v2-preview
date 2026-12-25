import { describe, expect, it, vi } from "vitest";
import type { AutoTaggingManagerLogic } from "./auto-tagging-manager-logic";
import {
  group,
  reportedContexts,
  rule,
  setupManager,
  tag,
  ruleWrite,
} from "./test-auto-tagging-manager-logic";

describe("AutoTaggingManagerLogic", () => {
  it("loads the selectable tags by name and reads the rules again", async () => {
    const { logic, backend } = await setupManager();
    expect(logic.state.loadState).toBe("success");
    expect(logic.state.tags.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(backend.autoTagging.loadRulesIntoCache).toHaveBeenCalledWith({
      force: true,
    });
    expect(logic.state.mode).toBe("list");
  });

  it("opens the initial rule, and a new rule with the initial tag", async () => {
    const edit = await setupManager({ inputs: { initialRuleId: "r1" } });
    expect(edit.logic.state).toMatchObject({
      mode: "edit",
      editingRuleId: "r1",
      rulesExpression: { type: "keyword", text: "memex" },
    });
    const create = await setupManager({ inputs: { initialAddTagId: "b" } });
    expect(create.logic.state).toMatchObject({
      mode: "edit",
      isCreatingRule: true,
      addTagIds: ["b"],
    });
  });

  it("reports a failed load", async () => {
    const { logic, backend } = await setupManager();
    backend.tags.loadAllTagsIntoCache.mockRejectedValue(new Error("offline"));
    await logic.load();
    expect(logic.state).toMatchObject({
      loadState: "error",
      loadError: "offline",
      errorMessage: "offline",
    });
    expect(reportedContexts(backend)).toEqual([
      "red: Auto-tagging manager load failed",
    ]);
  });

  it("asks before it discards the edits of a rule", async () => {
    const { logic, onClose } = await setupManager();
    logic.editRule("r1");
    expect(logic.requestClose()).toBe(true);
    logic.toggleAddTag("b");
    expect(logic.requestClose()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    logic.plugins.confirmation.confirm();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  describe("save", () => {
    it("creates a rule from the draft and goes back to the list", async () => {
      const { logic, backend } = await setupManager({
        inputs: { initialAddTagId: "b" },
      });
      logic.toggleAddTag("deleted-tag");
      logic.setRulesExpression(
        group(
          { type: "ai", prompt: " about birds " },
          { type: "keyword", text: " owl " },
          { type: "contentType", contentType: "web" },
          { type: "not", child: { type: "contentType", contentType: "web" } },
          { type: "ai", prompt: "about nests" },
        ),
      );

      expect(await logic.saveCurrentRule()).toBe("new-rule");

      expect(backend.autoTagging.createRule).toHaveBeenCalledExactlyOnceWith({
        tag_id: "b",
        add_tag_ids: ["b"],
        enabled: true,
        text_queries: ["owl"],
        ai_prompt: "about birds\n\nabout nests",
        content_types: ["web"],
        condition_expression: {
          type: "group",
          operator: "AND",
          children: [
            { type: "aiPrompt", prompt: "about birds" },
            { type: "keyword", text: "owl" },
            { type: "contentType", contentType: "web" },
            {
              type: "not",
              child: { type: "contentType", contentType: "web" },
            },
            { type: "aiPrompt", prompt: "about nests" },
          ],
        },
      });
      expect(logic.state).toMatchObject({
        mode: "list",
        isCreatingRule: false,
      });
    });

    it("updates the open rule, and saves no prompt when it has none", async () => {
      const { logic, backend } = await setupManager();
      logic.editRule("r1");
      logic.setEnabled(false);
      expect(await logic.saveCurrentRule()).toBe("r1");
      expect(backend.autoTagging.updateRule).toHaveBeenCalledExactlyOnceWith(
        "r1",
        expect.objectContaining({
          add_tag_ids: ["a"],
          enabled: false,
          ai_prompt: null,
          text_queries: ["memex"],
        }),
      );
      expect(logic.state.mode).toBe("list");
    });

    it("refuses a draft that is not complete, in a fixed order", async () => {
      const { logic, backend } = await setupManager();
      logic.startCreatingRule("deleted-tag");
      logic.setRulesTextError("bad text");
      const save = async () => {
        expect(await logic.saveCurrentRule()).toBeNull();
        expect(logic.state.saveError).toBe(logic.state.errorMessage);
        return logic.state.errorMessage;
      };
      expect(await save()).toBe("Choose at least one tag to add.");
      logic.toggleAddTag("a");
      expect(await save()).toBe("Fix the rule text before saving.");
      logic.setRulesTextError(null);
      const incomplete = await save();
      expect(incomplete).toEqual(expect.any(String));
      expect(incomplete).not.toBe("Fix the rule text before saving.");
      expect(backend.autoTagging.createRule).not.toHaveBeenCalled();
    });

    it("asks for a provider when an AI rule has none", async () => {
      const { logic, backend } = await setupManager();
      backend.settings.state.settings.aiChat.config.aiProviderConnections = [
        { status: "error" },
      ];
      logic.startCreatingRule("a");
      logic.setRulesExpression(group({ type: "ai", prompt: "birds" }));
      expect(await logic.saveCurrentRule()).toBeNull();
      expect(backend.showFullScreenOverlay).toHaveBeenCalledOnce();
      expect(backend.showFullScreenOverlay.mock.calls[0][0]).toBe(
        "ai-provider-connection-required",
      );
      expect(logic.state.saveError).toBe(
        "An AI prompt rule needs an AI subscription.",
      );

      expect(logic.canUseRuleKind("keyword")).toBe(true);
      backend.settings.state.aiProviderConnectionsLoadState = "running";
      expect(logic.canUseRuleKind("ai")).toBe(true);
    });

    it("shows the error of a draft that cannot be read", async () => {
      const { logic, backend } = await setupManager();
      logic.editRule("r1");
      logic.setRulesExpression({ type: "group", operator: "AND" } as never);
      expect(await logic.saveCurrentRule()).toBeNull();
      expect(logic.state.saveState).toBe("error");
      expect(logic.state.saveError).toMatch(/undefined/);
      expect(backend.autoTagging.updateRule).not.toHaveBeenCalled();
    });

    it("shows and reports a failed save, and reports it also after cleanup", async () => {
      const { logic, backend } = await setupManager();
      logic.editRule("r1");
      backend.autoTagging.updateRule.mockReturnValue(
        ruleWrite(async () => {
          throw new Error("offline");
        }),
      );
      await logic.saveCurrentRule();
      expect(logic.state).toMatchObject({
        mode: "edit",
        saveState: "error",
        saveError: "offline",
        errorMessage: "offline",
      });

      const saving = logic.saveCurrentRule();
      await logic.cleanup();
      expect(await saving).toBeNull();
      expect(reportedContexts(backend)).toEqual([
        "red: Could not save auto-tagging rule",
        "red: Could not save auto-tagging rule",
      ]);
    });
  });

  it("does not replace edits with rules that load late", async () => {
    const { logic, backend } = await setupManager({
      inputs: { initialRuleId: "r1" },
    });
    const load = Promise.withResolvers<ReturnType<typeof rule>[]>();
    backend.autoTagging.loadRulesIntoCache.mockReturnValueOnce(load.promise);
    const loading = logic.load();
    logic.toggleAddTag("b");
    load.resolve([rule("r1")]);
    await loading;
    expect(logic.state).toMatchObject({
      loadState: "success",
      addTagIds: ["a", "b"],
    });
  });

  it.each([
    {
      name: "the typed text that is not a rule yet",
      act: (logic: AutoTaggingManagerLogic) =>
        logic.setRulesTextError("Close the quote."),
      expected: { mode: "edit", rulesTextError: "Close the quote." },
    },
    {
      name: "the typed rule",
      act: (logic: AutoTaggingManagerLogic) =>
        logic.setRulesExpression(group({ type: "keyword", text: "owl" })),
      expected: {
        mode: "edit",
        rulesExpression: group({ type: "keyword", text: "owl" }),
      },
    },
    {
      name: "the list after Back",
      act: (logic: AutoTaggingManagerLogic) => logic.goBack(),
      expected: { mode: "list" },
    },
  ])(
    "keeps $name when a tag's Add Rule loads late",
    async ({ act, expected }) => {
      const { logic, backend } = await setupManager({
        inputs: { initialAddTagId: "a" },
      });
      expect(logic.state.addTagIds).toEqual(["a"]);
      const load = Promise.withResolvers<ReturnType<typeof rule>[]>();
      backend.autoTagging.loadRulesIntoCache.mockReturnValueOnce(load.promise);
      const loading = logic.load();
      act(logic);
      load.resolve([rule("r1")]);
      await loading;
      expect(logic.state).toMatchObject({ loadState: "success", ...expected });
    },
  );

  it("deletes the open rule after a confirmation", async () => {
    const { logic, backend } = await setupManager();
    logic.editRule("r1");
    const refused = logic.confirmDeleteCurrentRule();
    logic.plugins.confirmation.cancel();
    await refused;
    expect(backend.autoTagging.deleteRule).not.toHaveBeenCalled();

    const confirmed = logic.confirmDeleteCurrentRule();
    logic.plugins.confirmation.confirm();
    await confirmed;
    expect(backend.autoTagging.deleteRule).toHaveBeenCalledWith("r1");
    expect(logic.state.mode).toBe("list");
  });

  describe("enable switch", () => {
    it("flips at once and flips back when the save fails", async () => {
      const { logic, backend } = await setupManager();
      await logic.setRuleEnabled("r2", true);
      backend.autoTagging.updateRule.mockReturnValue(
        ruleWrite(async () => {
          throw new Error("offline");
        }),
      );
      const toggling = logic.setRuleEnabled("r1", false);
      expect(logic.state.enabledOverrides).toEqual({ r1: false, r2: true });
      await toggling;
      expect(logic.state.enabledOverrides).toEqual({ r2: true });
      expect(logic.state.errorMessage).toBe(
        "Could not disable the rule: offline",
      );
    });

    it("reports a failed save also after cleanup", async () => {
      const { logic, backend } = await setupManager();
      const update = Promise.withResolvers<undefined>();
      backend.autoTagging.updateRule.mockReturnValue(
        ruleWrite(() => update.promise),
      );
      const toggling = logic.setRuleEnabled("r1", false);
      await logic.cleanup();
      update.reject(new Error("offline"));
      await toggling;
      expect(reportedContexts(backend)).toEqual([
        "red: Auto-tagging rule enable toggle failed",
      ]);
    });

    it("refuses to enable a rule that lost its tag", async () => {
      const { logic, backend } = await setupManager({
        rules: [rule("lost", { missing_tag: true })],
      });
      await logic.setRuleEnabled("lost", true);
      expect(logic.state.errorMessage).toContain("lost its tag");
      expect(backend.autoTagging.updateRule).not.toHaveBeenCalled();
    });
  });

  it("replaces a tag that it has and adds a new one by name", async () => {
    const { logic } = await setupManager();
    logic.selectAddTag(tag("a", { name: "Renamed" }) as never);
    logic.selectAddTag(tag("0") as never);
    expect(logic.state.tags.map(({ name }) => name)).toEqual([
      "Renamed",
      "Tag 0",
      "Tag b",
    ]);
    expect(logic.state.addTagIds).toEqual(["a", "0"]);
  });

  it("reports a support chat that did not open", async () => {
    const { logic, backend } = await setupManager();
    backend.openSupportChat.mockRejectedValue(new Error("blocked"));
    logic.openSupportChat({ currentTarget: {} as Element });
    await vi.waitFor(() =>
      expect(logic.state).toMatchObject({
        supportState: "error",
        supportError: "blocked",
      }),
    );
    expect(reportedContexts(backend)).toEqual([
      "yellow: Failed to open auto-tagging support chat",
    ]);
  });
});
