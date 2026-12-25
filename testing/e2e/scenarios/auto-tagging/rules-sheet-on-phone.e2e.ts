import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { createKeywordRule, signIn, tagContent, test } from "../../fixtures.ts";
import { AddContentPageObject } from "../../page-objects/add-content-page-object.ts";
import { AutoTaggingPageObject } from "../../page-objects/auto-tagging-page-object.ts";
import { PhoneDashboardPageObject } from "../../page-objects/phone-dashboard-page-object.ts";
import { TagFilterListPageObject } from "../../page-objects/tag-filter-list-page-object.ts";

describe("the auto-tagging rules on a phone", () => {
  test("the Queue and New icons open the queue and the rule designer", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const dashboard = new PhoneDashboardPageObject(app, browser, screen);
    const addContent = new AddContentPageObject(app, screen);
    const autoTagging = new AutoTaggingPageObject(screen);
    await dashboard.goto();
    await addContent.openAutoTagging();
    await expect(autoTagging.addRulePhoneHeading).toBeVisible();
    await autoTagging.backToRulesButton.click();
    await expect(autoTagging.rulesListHeading).toBeVisible();

    await autoTagging.queueButton.click();
    await expect(autoTagging.queueDialog).toBeVisible();
    await autoTagging.closeQueueButton.click();
    await expect(autoTagging.rulesListHeading).toBeVisible();
    await expect(autoTagging.queueDialog).toBeHidden();

    await autoTagging.newRuleButton.click();
    await expect(autoTagging.addRulePhoneHeading).toBeVisible();
    await expect(autoTagging.saveButton).toBeVisible();
  });

  test("a tag's Add Rule opens the rule designer with the short titles", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const account = await accounts.create();
    const tag = await tagContent(account, "Fermented foods", []);
    await createKeywordRule(account, tag.id, "kefir");
    await signIn(app, browser, account);
    const dashboard = new PhoneDashboardPageObject(app, browser, screen);
    const autoTagging = new AutoTaggingPageObject(screen);
    await dashboard.goto();
    await dashboard.filtersButton.click();
    await new TagFilterListPageObject(screen).chooseAction(
      tag.name,
      "Add Rule",
    );

    await expect(autoTagging.dialog).toBeVisible();
    await evidence.capture("add-rule-of-a-tag", autoTagging.dialog);
    await expect(autoTagging.addRulePhoneHeading).toBeVisible();
    await expect(autoTagging.saveButton).toBeVisible();

    await autoTagging.backToRulesButton.click();
    await autoTagging.selectRuleAt(0);
    await expect(autoTagging.editRulePhoneHeading).toBeVisible();
    await expect(autoTagging.deleteRuleButton).toBeVisible();
    await evidence.capture("edit-rule-of-a-tag", autoTagging.dialog);
  });
});
