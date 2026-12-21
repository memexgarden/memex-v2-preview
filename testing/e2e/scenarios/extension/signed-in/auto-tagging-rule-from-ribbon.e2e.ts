import { randomUUID } from 'node:crypto'
import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { ExtensionAutoTaggingPageObject } from '../../../page-objects/extension-auto-tagging-page-object.ts'
import { ExtensionRibbonPageObject } from '../../../page-objects/extension-ribbon-page-object.ts'
import { ExtensionTagPickerPageObject } from '../../../page-objects/extension-tag-picker-page-object.ts'

// Real public pages. "lactobacillus" occurs in the Kefir article and not in
// the Croissant article (checked against the live pages on 2026-12-15).
const KEYWORD = 'lactobacillus'
const MATCHING_URL = 'https://en.wikipedia.org/wiki/Kefir'
const OTHER_URL = 'https://en.wikipedia.org/wiki/Croissant'

const RULES_SQL = `
    select rule.id, rule.enabled, rule.condition_expression, rule.add_tag_ids
    from user_auto_tagging_rules rule
    join user_tags tag on tag.id = rule.tag_id
    where rule.user_id = $1 and tag.name = $2`

const KEYWORD_RULES_SQL = `
    select id from user_auto_tagging_rules
    where user_id = $1 and condition_expression::text like '%' || $2 || '%'`

const PAGE_TAGS_SQL = `
    select tag.name
    from user_content_entity_tags link
    join user_tags tag on tag.id = link.tag_id
    join content_entities page on page.id = link.content_entity_id
    where link.user_id = $1 and page.metadata->>'url' = $2 and tag.name = $3`

// The page in the account's library (not only touched by a highlight).
const SAVED_PAGES_SQL = `
    select ce.id
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`

// The auto-tagging stage of the save's processing run, done or not.
const AUTO_TAGGING_STATUS_SQL = `
    select request.auto_tagging_status as status
    from content_processing_requests request
    join content_entities page on page.id = request.content_entity_id
    where request.user_id = $1 and page.metadata->>'url' = $2`

test('a person creates a keyword rule from the ribbon, and a page saved afterwards with the keyword gets its tag', async ({
    browser,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const userId = signedInExtension.id
    const tagName = `fermented-${randomUUID().slice(0, 6)}`
    const inPage = extension.inPage(browser)
    const ribbon = new ExtensionRibbonPageObject(inPage, browser)
    const rules = new ExtensionAutoTaggingPageObject(inPage)
    const picker = new ExtensionTagPickerPageObject(inPage)
    expect(await extensionDb.query(RULES_SQL, [userId, tagName])).toEqual([])
    // Both pages are saved only after the rule exists.
    for (const url of [MATCHING_URL, OTHER_URL]) {
        expect(await extensionDb.query(SAVED_PAGES_SQL, [userId, url])).toEqual(
            [],
        )
    }
    const keywordRulesBefore = await extensionDb.query(KEYWORD_RULES_SQL, [
        userId,
        KEYWORD,
    ])

    // Shift+click on Add Tags opens the rules; New opens the designer.
    await extension.openWebsite(browser, MATCHING_URL)
    await ribbon.open()
    await ribbon.openAutoTaggingRules()
    await expect(rules.rulesListHeading).toBeVisible()
    await rules.newRuleButton.click()
    await expect(rules.addRuleHeading).toBeVisible()

    // The rule's tag is created in the designer's own tag picker.
    await rules.addTagButton.click()
    await picker.createTag(tagName)
    await picker.close()
    await rules.chooseCondition('Keyword')
    await rules.keywordField.fill(KEYWORD)
    await rules.saveButton.click()
    await rules.saveMenuItem('Only future saves').click()

    // Visible: back in the list with the new keyword rule.
    await expect(rules.rulesListHeading).toBeVisible()
    await expect(rules.ruleTag(tagName)).toBeVisible()
    // The account is shared by the run, so earlier runs' rules may be listed.
    await expect(rules.ruleTexts(`keyword:${KEYWORD}`)).toHaveCount(
        keywordRulesBefore.length + 1,
    )
    // Persisted: one enabled rule for the tag, with the keyword.
    await expect
        .poll(
            async () =>
                (await extensionDb.query(RULES_SQL, [userId, tagName])).length,
        )
        .toBe(1)
    const [rule] = await extensionDb.query<{
        enabled: boolean
        condition_expression: unknown
    }>(RULES_SQL, [userId, tagName])
    expect(rule!.enabled).toBe(true)
    expect(JSON.stringify(rule!.condition_expression)).toContain(KEYWORD)
    await rules.closeButton.click()
    await expect(rules.dialog).toBeHidden()
    // Creating the tag in the designer did not tag the open page.
    expect(
        await extensionDb.query(PAGE_TAGS_SQL, [userId, MATCHING_URL, tagName]),
    ).toEqual([])

    // A page with the keyword, saved from the ribbon after the rule.
    await ribbon.open()
    await ribbon.savePage.tap()
    await expect(ribbon.saved).toBeVisible()
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query(PAGE_TAGS_SQL, [
                        userId,
                        MATCHING_URL,
                        tagName,
                    ])
                ).length,
            { timeout: 90_000 },
        )
        .toBe(1)
    // Visible: reloaded, the page's tag picker shows the tag as selected.
    await extension.openWebsite(browser, MATCHING_URL)
    await browser.keyboard.press('Alt+t')
    await picker.searchField.fill(tagName)
    await expect(picker.selectedTag(tagName)).toBeVisible()
    await picker.close()

    // A page without the keyword, saved the same way, stays untagged.
    await extension.openWebsite(browser, OTHER_URL)
    await ribbon.open()
    await ribbon.savePage.tap()
    await expect(ribbon.saved).toBeVisible()
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<{ status: string }>(
                        AUTO_TAGGING_STATUS_SQL,
                        [userId, OTHER_URL],
                    )
                ).map((row) => row.status),
            { timeout: 90_000 },
        )
        .toEqual(['completed'])
    expect(
        await extensionDb.query(PAGE_TAGS_SQL, [userId, OTHER_URL, tagName]),
    ).toEqual([])
    await extension.openWebsite(browser, OTHER_URL)
    await browser.keyboard.press('Alt+t')
    await picker.searchField.fill(tagName)
    await expect(picker.tag(tagName)).toBeVisible()
    await expect(picker.selectedTag(tagName)).toBeHidden()
    await picker.close()
})
