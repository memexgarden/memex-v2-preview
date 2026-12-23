import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { savePage, signIn, test } from "../../fixtures.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { PromptTemplatesPageObject } from "../../page-objects/prompt-templates-page-object.ts";

describe("add a summary to a prompt template", () => {
  test("shows one error after a failed summary read and lets the user retry", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const account = await accounts.create();
    // The local demo indexes this Royal Institution talk with its transcript.
    const video = await savePage(
      account,
      "https://www.youtube.com/watch?v=B1WP3jgavbA",
    );
    const title = video.title!;
    await signIn(app, browser, account);
    const ask = new AskChatPageObject(app, screen, browser);
    const templates = new PromptTemplatesPageObject(screen);
    await ask.goto();
    await templates.addButton.click();
    await templates.chooseFullSummary("Quantum", title);
    await evidence.capture("summary-option", templates.referenceOption(title));
    await expect(templates.referenceErrors).toHaveCount(0);

    const summaryRead = new RegExp(
      `/api/v1/rest/content_entities_relationships\\?.*target_id=eq\\.${video.id}`,
    );
    let interrupted = false;
    await browser.route(summaryRead, (route) => {
      interrupted = true;
      return route.abort();
    });
    await templates.selectReference(title);

    await expect.poll(() => interrupted).toBe(true);
    await expect(templates.referenceErrors).toHaveCount(1);
    await expect(templates.referenceErrors).toBeVisible();
    await expect(templates.referenceErrors).toHaveText(
      "Couldn’t load the summary. Select the result again to retry.",
    );
    // A modal backdrop can cover an element that passes toBeVisible.
    await templates.referenceErrors.hover();
    await evidence.capture("picker-failure", templates.referencePicker);
    await evidence.capture("summary-error", templates.referenceErrors);

    await templates.tabToReferenceMode(title);
    const mode = templates.referenceMode(title);
    await expect(mode).toBeFocused();
    const picker = await templates.referencePicker.boundingBox();
    const control = await mode.boundingBox();
    if (!picker || !control)
      throw new Error("Missing picker or reference mode");
    expect(control.y + control.height).toBeLessThanOrEqual(
      picker.y + picker.height,
    );
    await evidence.capture("focused-reference-mode", mode);

    await browser.unroute(summaryRead);
    await templates.selectReference(title);
    await expect(templates.promptField.getByText(title)).toBeVisible();
    await expect(templates.referencePicker).toBeHidden();
  });
});
