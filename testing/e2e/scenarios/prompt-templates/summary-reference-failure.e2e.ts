import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import {
  interruptSummaryReads,
  savePage,
  signIn,
  tagContent,
  test,
} from "../../fixtures.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { PromptTemplatesPageObject } from "../../page-objects/prompt-templates-page-object.ts";

describe("add a summary to a prompt template", () => {
  test("shows a card-scoped error after a failed summary read, clears stale errors, and lets the user retry", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const account = await accounts.create();
    // Both local demo videos are indexed with transcripts and match "physics".
    const [video, otherVideo] = await Promise.all([
      savePage(account, "https://www.youtube.com/watch?v=B1WP3jgavbA"),
      savePage(account, "https://www.youtube.com/watch?v=jM-b5-uD6jU"),
    ]);
    await tagContent(account, "Physics", [video.id]);
    const title = video.title!;
    const otherTitle = otherVideo.title!;
    await signIn(app, browser, account);
    const ask = new AskChatPageObject(app, screen, browser);
    const templates = new PromptTemplatesPageObject(screen);
    await ask.goto();
    await templates.addButton.click();
    await templates.chooseFullSummary("physics", title);
    await expect(templates.referenceOption(otherTitle)).toBeVisible({
      timeout: 10_000,
    });
    await evidence.capture("summary-option", templates.referenceOption(title));
    await expect(templates.referenceErrors).toHaveCount(0);

    // Scroll to the bottom of the tall expanded card so its header starts above the picker viewport.
    await templates.scrollToReferenceMode(title);
    const pickerBefore = await templates.referencePicker.boundingBox();
    const optionBefore = await templates.referenceOption(title).boundingBox();
    if (!pickerBefore || !optionBefore)
      throw new Error("Missing picker or expanded result card");
    expect(optionBefore.y).toBeLessThan(pickerBefore.y);

    const fault = await interruptSummaryReads(browser, video.id);
    await templates.selectScrolledReference(title);

    await expect.poll(fault.count).toBeGreaterThan(0);
    await expect(templates.referenceErrors).toHaveCount(1);
    const cardError = templates.referenceError(title);
    await expect(cardError).toHaveCount(1);
    await expect(templates.referenceError(otherTitle)).toHaveCount(0);
    await expect(cardError).toBeVisible();
    await expect(cardError).toHaveText(
      "Couldn’t load the summary. Select the result again to retry.",
    );

    const pickerAfter = await templates.referencePicker.boundingBox();
    const errorBox = await cardError.boundingBox();
    if (!pickerAfter || !errorBox)
      throw new Error("Missing picker or card summary alert");
    expect(errorBox.y).toBeGreaterThanOrEqual(pickerAfter.y - 1);
    expect(errorBox.y + errorBox.height).toBeLessThanOrEqual(
      pickerAfter.y + pickerAfter.height + 1,
    );

    // A modal backdrop can cover an element that passes toBeVisible.
    await cardError.hover();
    await evidence.capture("picker-failure", templates.referencePicker);
    await evidence.capture("failed-card", templates.referenceOption(title));
    await evidence.capture("summary-error", cardError);

    await templates.tabToReferenceMode(title);
    const mode = templates.referenceMode(title);
    await expect(mode).toBeFocused();
    const pickerFocus = await templates.referencePicker.boundingBox();
    const control = await mode.boundingBox();
    if (!pickerFocus || !control)
      throw new Error("Missing picker or reference mode");
    expect(control.y + control.height).toBeLessThanOrEqual(
      pickerFocus.y + pickerFocus.height,
    );
    await evidence.capture("focused-reference-mode", mode);

    await templates.setReferenceMode(title, "Add relevant chunks");
    await expect(templates.referenceErrors).toHaveCount(0);

    await templates.setReferenceMode(title, "Add full summary");
    const previousCount = fault.count();
    await templates.selectReference(title);
    await expect.poll(fault.count).toBeGreaterThan(previousCount);
    await expect(cardError).toHaveCount(1);
    await templates.referenceTag(title, "Physics").click();
    await expect(templates.referenceErrors).toHaveCount(0);

    await browser.keyboard.press("Escape");
    await expect(templates.referencePicker).toBeHidden();
    await templates.chooseFullSummary("Multiverse", title);
    await expect(templates.referenceErrors).toHaveCount(0);

    await fault.restore();
    await templates.selectReference(title);
    await expect(templates.promptField.getByText(title)).toBeVisible();
    await expect(templates.referencePicker).toBeHidden();
  });
});
