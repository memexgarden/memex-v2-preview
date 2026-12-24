import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ShortcutActionId } from "@app/common/features/users/types";
import { buildSavedPage } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { getHighlightTooltipSetting } from "../../utils/highlight-tooltip-settings";
import { mouseUp, selectText } from "./test-highlighting-tooltip";
import { setupTooltipApp } from "./test-tooltip-app";

type TooltipApp = Awaited<ReturnType<typeof setupTooltipApp>>;

const pressShortcut =
  (shortcutId: ShortcutActionId) =>
  ({ globalLogic }: TooltipApp) =>
    globalLogic.events.emit({ type: "shortcutTriggered", shortcutId });

describe("HighlightingTooltipLogic writes that outlive the tooltip", () => {
  it.each([false, true])(
    "reports a failed color change one time (tooltip closed during the save: %s)",
    async (closeDuringSave) => {
      const app = await setupTooltipApp();
      const { tooltip, sql, firstUser } = app;
      const { selectorId } = await app.highlight("Selected words");
      await tooltip.handleHighlightClick({ contentId: selectorId });
      // Another device removed the highlight, so the database has no row to change.
      await sql.query(
        "delete from public.user_content_entities where user_id = $1 and content_id = $2",
        [firstUser.id, selectorId],
      );
      const save = app.holdNext("user_content_entities");

      const changing = tooltip.selectColor(3);
      await save.reached;
      if (closeDuringSave) await tooltip.cleanup();
      save.release();
      await changing;

      expect(app.errors).toEqual(["Could not save the highlight color."]);
      expect(app.capturedContexts()).toEqual([
        "highlighting-tooltip:change-highlight-color",
      ]);
    },
    30_000,
  );

  it("stores the color of a clicked highlight after the tooltip closes", async () => {
    const app = await setupTooltipApp();
    const { tooltip } = app;
    const { selectorId } = await app.highlight("Selected words");
    await tooltip.handleHighlightClick({ contentId: selectorId });
    const save = app.holdNext("user_content_entities");

    const changing = tooltip.selectColor(3);
    await save.reached;
    await tooltip.cleanup();
    save.release();
    await changing;

    expect(await app.storedHighlights()).toContainEqual({
      id: selectorId,
      type: "selector",
      color: 3,
    });
    expect(app.errors).toEqual([]);
  }, 30_000);

  it("stores the highlight and reports a default color that was not saved", async () => {
    const app = await setupTooltipApp();
    selectText("Selected words");
    mouseUp();
    await app.refuseSettingSaves();

    await app.tooltip.selectColor(2);

    expect(await app.storedHighlights()).toEqual([
      expect.objectContaining({ type: "annotation" }),
      expect.objectContaining({ type: "selector", color: 2 }),
    ]);
    expect((await app.storedSettings()).highlightColors.localConfig).toEqual({
      defaultColor: 1,
    });
    expect(app.errors).toEqual(["Could not save the default highlight color."]);
    expect(app.capturedContexts()).toEqual([
      "highlighting-tooltip:save-default-color",
    ]);
  }, 30_000);

  it.each([
    {
      name: "turning the tooltip on",
      save: ({ tooltip }: TooltipApp) => tooltip.enableHighlightTooltip(),
    },
    {
      name: "blocking the page",
      save: ({ tooltip }: TooltipApp) =>
        tooltip.blockHighlightTooltipOnCurrentPage(),
    },
    {
      name: "the highlight shortcut",
      save: ({ tooltip }: TooltipApp) =>
        tooltip.handleShortcutTriggered({ shortcutId: "createHighlight" }),
    },
  ])(
    "reports a setting that $name did not save",
    async ({ save }) => {
      const app = await setupTooltipApp();
      const before = getHighlightTooltipSetting(await app.storedSettings());
      await app.refuseSettingSaves();

      await save(app);

      expect(app.errors).toEqual([
        "Could not save the highlight tooltip setting.",
      ]);
      expect(app.capturedContexts()).toEqual([
        "highlighting-tooltip:save-setting",
      ]);
      expect(app.notifications).toEqual([]);
      expect(getHighlightTooltipSetting(await app.storedSettings())).toEqual(
        before,
      );
    },
    30_000,
  );

  it.each([
    {
      name: "createHighlight shortcut",
      start: pressShortcut("createHighlight"),
      message: "Could not save the highlight.",
      context: "highlighting-tooltip:create-highlight",
    },
    {
      name: "automatic highlight",
      start: ({ tooltip }: TooltipApp) => {
        tooltip.toggleAutoHighlightMode();
        mouseUp();
      },
      message: "Could not save the highlight.",
      context: "highlighting-tooltip:create-highlight",
    },
    {
      name: "createAnnotation shortcut",
      start: pressShortcut("createAnnotation"),
      message: "Could not save the highlight.",
      context: "highlighting-tooltip:create-highlight",
    },
    {
      name: "askAi shortcut",
      start: pressShortcut("askAi"),
      message: "Could not ask AI about the selection. Please try again.",
      context: "highlighting-tooltip:ask-ai",
    },
  ])(
    "reports a failed $name one time",
    async ({ start, message, context }) => {
      const app = await setupTooltipApp();
      const { globalLogic } = app;
      const unhandled = vi.fn();
      process.on("unhandledRejection", unhandled);
      onTestFinished(() => {
        process.off("unhandledRejection", unhandled);
      });
      // A highlight needs the external ID of its page.
      const pageId = crypto.randomUUID();
      globalLogic.addContentEntitiesToCache([buildSavedPage(pageId)]);
      globalLogic.activateViewerContent(pageId, { readyForStorageOps: true });
      selectText("Selected words");

      await start(app);

      await vi.waitFor(() => expect(app.errors).toEqual([message]));
      await vi.waitFor(() => expect(app.capturedContexts()).toEqual([context]));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(app.errors).toHaveLength(1);
      expect(unhandled).not.toHaveBeenCalled();
      expect(await app.storedHighlights()).toEqual([]);
    },
    30_000,
  );
});
