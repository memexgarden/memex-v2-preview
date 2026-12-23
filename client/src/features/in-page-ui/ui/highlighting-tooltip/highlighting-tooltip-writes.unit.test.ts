import { describe, expect, it } from "vitest";
import { getHighlightTooltipSetting } from "../../utils/highlight-tooltip-settings";
import { mouseUp, selectText } from "./test-highlighting-tooltip";
import { setupTooltipApp } from "./test-tooltip-app";

type TooltipApp = Awaited<ReturnType<typeof setupTooltipApp>>;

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
});
