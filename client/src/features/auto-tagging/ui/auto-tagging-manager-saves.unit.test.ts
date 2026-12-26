import { describe, expect, it, onTestFinished, vi } from "vitest";
import { AutoTagBackfillQueueLogic } from "./auto-tag-backfill-queue-logic";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  RULES_TABLE,
  setupAutoTaggingApp,
  setupManagerApp,
} from "./test-auto-tagging-app";
import { group } from "./test-auto-tagging-manager-logic";

describe("AutoTaggingManagerLogic saves to Storage", () => {
  async function startCreate() {
    const app = await setupManagerApp();
    app.logic.startCreatingRule(app.birds);
    app.logic.setRulesExpression(group({ type: "keyword", text: "owl" }));
    const write = app.holdNext(RULES_TABLE);
    const saving = app.logic.saveCurrentRule();
    await write.reached;
    return { ...app, write, saving };
  }

  it("keeps edits made during a create and saves them to the created rule", async () => {
    const { logic, write, saving, birds, nests, storedRules } =
      await startCreate();
    logic.toggleAddTag(nests);
    write.release();
    const ruleId = await saving;
    expect(logic.state).toMatchObject({
      mode: "edit",
      editingRuleId: ruleId,
      isCreatingRule: false,
      addTagIds: [birds, nests],
    });
    expect(logic.isEditorDirty()).toBe(true);

    expect(await logic.saveCurrentRule()).toBe(ruleId);
    expect(await storedRules()).toMatchObject([
      { id: ruleId, add_tag_ids: [birds, nests] },
    ]);
    expect(logic.state.mode).toBe("list");
  });

  it("leaves a rule that opened during a create alone", async () => {
    const { logic, plugin, write, saving, insertRule, storedRules } =
      await startCreate();
    const otherId = await insertRule();
    await plugin.loadRulesIntoCache({ force: true });
    logic.editRule(otherId);
    write.release();
    const ruleId = await saving;
    expect(logic.state).toMatchObject({ mode: "edit", editingRuleId: otherId });
    expect((await storedRules()).map(({ id }) => id)).toContain(ruleId);
  });

  it("still shows a failed create after an edit", async () => {
    const { logic, write, saving, birds, nests } = await startCreate();
    logic.toggleAddTag(nests);
    write.fail(new Error("offline"));
    expect(await saving).toBeNull();
    expect(logic.state).toMatchObject({
      mode: "edit",
      isCreatingRule: true,
      addTagIds: [birds, nests],
      saveState: "error",
      errorMessage: "Something went wrong",
    });
  });

  it("deletes the rule of the question when another rule opens", async () => {
    const { logic, plugin, insertRule, storedRules } = await setupManagerApp();
    const asked = await insertRule();
    const opened = await insertRule();
    await plugin.loadRulesIntoCache({ force: true });
    onTestFinished(logic.plugins.confirmation.mountDialog());
    logic.editRule(asked);
    const deleting = logic.confirmDeleteCurrentRule();
    logic.editRule(opened);
    logic.plugins.confirmation.confirm();
    await deleting;
    expect((await storedRules()).map(({ id }) => id)).toEqual([opened]);
    expect(logic.state).toMatchObject({ mode: "edit", editingRuleId: opened });
  });

  it("keeps the count in the AI question until the backfill starts", async () => {
    const { logic, cloud, birds, storedRules } = await setupManagerApp();
    const requests: unknown[] = [];
    const accepted = Promise.withResolvers<undefined>();
    cloud.setMockResponse("get-auto-tagging-backfill-estimate", {
      eligibleCount: 3,
    });
    cloud.setMockResponse(
      "enqueue-auto-tagging-backfill",
      async (request?: Record<string, unknown>) => {
        requests.push(request);
        await accepted.promise;
      },
    );
    logic.startCreatingRule(birds);
    logic.setRulesExpression(group({ type: "ai", prompt: "about birds" }));
    logic.openSaveMenu({} as DOMRect);
    await vi.waitFor(() =>
      expect(logic.state.fullLibraryScanCountState).toBe("ready"),
    );
    logic.applyToFullLibrary();
    logic.confirmAiBackfill();
    await vi.waitFor(() => expect(requests).toHaveLength(1));

    const [stored] = await storedRules();
    expect(stored.ai_prompt).toBe("about birds");
    expect(requests).toEqual([
      { rule_id: stored.id, target: { type: "library" } },
    ]);
    expect(logic.state.isAiBackfillConfirmOpen).toBe(true);
    expect(logic.getAiBackfillConfirmTitle(logic.state)).toBe(
      "This will analyse 3 items",
    );
    accepted.resolve(undefined);
    await vi.waitFor(() =>
      expect(logic.state).toMatchObject({
        isAiBackfillConfirmOpen: false,
        isBackfillQueueOpen: true,
      }),
    );
  });
});

describe("auto-tagging reads whose cloud function gives no answer", () => {
  it("shows a failed library count", async () => {
    const { logic, cloud } = await setupManagerApp();
    cloud.setMockResponse(
      "get-auto-tagging-backfill-estimate",
      async () => undefined,
    );
    logic.openSaveMenu({} as DOMRect);
    await vi.waitFor(() =>
      expect(logic.state.fullLibraryScanCountState).toBe("error"),
    );
    expect(logic.state.errorMessage).toContain(
      "Could not count the library items",
    );
  });

  it("shows only the queue of the account that is signed in", async () => {
    const app = await setupAutoTaggingApp();
    const queue = holdCloudCalls(app.cloud, "list-auto-tagging-backfill-queue");
    const logic = new AutoTagBackfillQueueLogic({
      browserWindow: { setInterval: () => 1, clearInterval: () => {} },
      bgModules: app.modules,
      initialInputs: {
        isOpen: true,
        context: { bgModules: app.modules, globalLogic: app.globalLogic },
      },
    } as unknown as ConstructorParameters<typeof AutoTagBackfillQueueLogic>[0]);
    onTestFinished(() => logic.cleanup());
    const start = logic.initialize();
    const old = await queue.next();
    await app.switchTo(app.second);
    app.globalLogic.acceptAuthenticatedUser(app.secondUser);
    old.reply.resolve({ items: [{ id: "old" }], hasNextPage: true });
    const current = await queue.next(1);
    expect(logic.state).toMatchObject({ items: [], loadState: "loading" });
    current.reply.resolve({ items: [], hasNextPage: false });
    await start;
    expect(logic.state).toMatchObject({ items: [], loadState: "ready" });
  });

  it("reports the real error of the queue read", async () => {
    const { modules, cloud, capturedErrors, globalLogic } =
      await setupAutoTaggingApp();
    cloud.setMockResponse(
      "list-auto-tagging-backfill-queue",
      async () => undefined,
    );
    const logic = new AutoTagBackfillQueueLogic({
      browserWindow: { setInterval: () => 1, clearInterval: () => {} },
      bgModules: modules,
      initialInputs: {
        isOpen: true,
        context: { bgModules: modules, globalLogic },
      },
    } as unknown as ConstructorParameters<typeof AutoTagBackfillQueueLogic>[0]);
    onTestFinished(() => logic.cleanup());
    await logic.initialize();
    expect(logic.state.loadState).toBe("error");
    expect(capturedErrors).toMatchObject([
      { type: "captureError", error: expect.any(TypeError) },
    ]);
  });
});
