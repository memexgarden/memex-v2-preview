import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type BackendProbe,
    savePages,
    signIn,
    tagContent,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { BottomSheetPageObject } from '../../page-objects/bottom-sheet-page-object.ts'
import { PhoneDashboardPageObject } from '../../page-objects/phone-dashboard-page-object.ts'

// Real public pages, checked against the live rendered pages and their
// wikitext on 2026-12-15: "lactobacillus" occurs in Kefir (15 times) and not
// in Croissant. Titles are read from what Memex fetched, never written here.
const KEYWORD = 'lactobacillus'
const KEFIR = 'https://en.wikipedia.org/wiki/Kefir'
const CROISSANT = 'https://en.wikipedia.org/wiki/Croissant'
const RULES_SHEET = 'Auto-tagging rules'

interface RuleRow {
    id: string
    enabled: boolean
    add_tag_ids: string[]
    condition_expression: unknown
}

describe('create an auto-tag rule on a phone', () => {
    test(
        'creates a keyword rule in the sheet and applies it to the library',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const [kefir, croissant] = await savePages(account, [
                KEFIR,
                CROISSANT,
            ])
            const tag = await tagContent(account, 'Fermented foods', [])
            await signIn(app, browser, account)
            const dashboard = new PhoneDashboardPageObject(app, browser, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await dashboard.goto()

            await createAndApplyRule(addContent, rules, tag.name)

            await expect(rules.ruleTexts).toHaveText([`keyword:${KEYWORD}`])
            await expect
                .poll(async () => rulesOf(backend, account))
                .toEqual([
                    expect.objectContaining({
                        enabled: true,
                        add_tag_ids: [tag.id],
                        condition_expression: {
                            type: 'keyword',
                            text: KEYWORD,
                        },
                    }),
                ])
            await expect
                .poll(
                    async () => ({
                        kefir: await tagIdsOf(backend, account, kefir!.id),
                        croissant: await tagIdsOf(
                            backend,
                            account,
                            croissant!.id,
                        ),
                    }),
                    { timeout: 120_000, interval: 3_000 },
                )
                .toEqual({ kefir: [tag.id], croissant: [] })
            // The cards show the applied tag only after a reload; the next
            // test covers that.
            await browser.reload()
            await expect(
                addContent.cardTag(kefir!.title!, tag.name),
            ).toBeVisible()
            await expect(dashboard.card(croissant!.title!)).toBeVisible()
            await expect(
                addContent.cardTag(croissant!.title!, tag.name),
            ).toBeHidden()
            await addContent.openAutoTagging()
            await expect(rules.addRulePhoneHeading).toBeVisible()
            await rules.backToRulesButton.click()
            await expect(rules.ruleTexts).toHaveText([`keyword:${KEYWORD}`])
            await expect(rules.ruleEnabledSwitches).toBeChecked()
        },
    )

    test(
        'the cards show the tag of a rule applied to the library without a reload',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const [kefir] = await savePages(account, [KEFIR])
            const tag = await tagContent(account, 'Fermented foods', [])
            await signIn(app, browser, account)
            const dashboard = new PhoneDashboardPageObject(app, browser, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            const sheets = new BottomSheetPageObject(screen)
            await dashboard.goto()
            await expect(dashboard.card(kefir!.title!)).toBeVisible()

            await createAndApplyRule(addContent, rules, tag.name, 1)

            await expect
                .poll(async () => tagIdsOf(backend, account, kefir!.id), {
                    timeout: 120_000,
                    interval: 3_000,
                })
                .toEqual([tag.id])
            await sheets.dismissWithEscape(RULES_SHEET)
            await expect(rules.dialog).toBeHidden()
            await expect(
                addContent.cardTag(kefir!.title!, tag.name),
            ).toBeVisible({ timeout: 30_000 })
        },
    )
})

/**
 * Creates the keyword rule in the phone's rules sheet and applies it to the
 * library of `libraryCount` items, then closes the queue that opens.
 */
async function createAndApplyRule(
    addContent: AddContentPageObject,
    rules: AutoTaggingPageObject,
    tagName: string,
    libraryCount = 2,
): Promise<void> {
    await addContent.openAutoTagging()
    await expect(rules.addRulePhoneHeading).toBeVisible()
    await rules.addRuleTag(tagName)
    await rules.chooseCondition('Keyword')
    await rules.keywordField.fill(KEYWORD)
    await rules.saveButton.click()
    await rules
        .saveMenuItem(
            `Apply to full library Scans ${libraryCount} item${libraryCount === 1 ? '' : 's'}`,
        )
        .click()
    // Applying to the library opens its queue over the rules.
    await expect(rules.queueDialog).toBeVisible()
    await rules.closeQueueButton.click()
    await expect(rules.queueDialog).toBeHidden()
    await expect(rules.rulesListHeading).toBeVisible()
}

async function rulesOf(
    backend: BackendProbe,
    account: TestAccount,
): Promise<RuleRow[]> {
    return backend.rows<RuleRow>(account, 'user_auto_tagging_rules', {
        select: 'id,enabled,add_tag_ids,condition_expression',
    })
}

async function tagIdsOf(
    backend: BackendProbe,
    account: TestAccount,
    contentId: string,
): Promise<string[]> {
    const rows = await backend.rows<{ tag_id: string }>(
        account,
        'user_content_entity_tags',
        { select: 'tag_id', content_entity_id: `eq.${contentId}` },
    )
    return rows.map((row) => row.tag_id).sort()
}
