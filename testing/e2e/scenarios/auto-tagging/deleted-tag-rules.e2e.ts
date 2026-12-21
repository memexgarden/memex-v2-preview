import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type BackendProbe,
    createKeywordRule,
    signIn,
    tagContent,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { TagFilterListPageObject } from '../../page-objects/tag-filter-list-page-object.ts'

// A real public page, checked against the live rendered page and its
// wikitext on 2026-12-15: the Kefir article contains "lactobacillus" 15
// times. Its title is read from what Memex fetched, never written here.
const KEYWORD = 'lactobacillus'
const KEFIR = 'https://en.wikipedia.org/wiki/Kefir'
const MISSING_TAG_MESSAGE =
    'This rule lost its tag. Choose a tag for it before you switch it on.'

interface SavedEntity {
    id: string
    metadata: { title?: string; normalized_url?: string }
}

interface RuleRow {
    id: string
    tag_id: string | null
    add_tag_ids: string[]
    enabled: boolean
    missing_tag: boolean
}

describe('rules of a deleted tag', () => {
    test(
        'a rule that loses one of its two tags keeps running with the other',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const fermented = await tagContent(account, 'Fermented foods', [])
            const probiotics = await tagContent(account, 'Probiotics', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const appShell = new AppShellPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            const tags = new TagFilterListPageObject(screen)
            await library.goto()
            // The fixture rule has one tag; a rule with two is made here.
            await openNewRule(addContent, rules, fermented.name)
            await rules.addRuleTag(probiotics.name)
            await rules.chooseCondition('Keyword')
            await rules.keywordField.fill(KEYWORD)
            await rules.saveButton.click()
            await rules.saveMenuItem('Only future saves').click()
            await expect(rules.rulesListHeading).toBeVisible()
            await expect
                .poll(async () => rulesOf(backend, account))
                .toEqual([
                    expect.objectContaining({
                        add_tag_ids: [fermented.id, probiotics.id],
                    }),
                ])
            const [rule] = await rulesOf(backend, account)
            await rules.closeButton.click()
            await expect(rules.dialog).toBeHidden()

            await tags.chooseAction(fermented.name, 'Delete')
            await tags.confirmDelete()

            await expect(tags.row(fermented.name)).toBeHidden()
            await expect
                .poll(async () => rulesOf(backend, account))
                .toEqual([
                    {
                        id: rule!.id,
                        tag_id: probiotics.id,
                        add_tag_ids: [probiotics.id],
                        enabled: true,
                        missing_tag: false,
                    },
                ])
            await openRules(addContent, rules)
            await expect(rules.ruleTexts).toHaveText([`keyword:${KEYWORD}`])
            await expect(rules.missingTagBadges).toHaveCount(0)
            await expect(rules.ruleEnabledSwitches).toBeChecked()
            await browser.reload()
            await expect(appShell.accountMenuButton).toBeEnabled()
            await openRules(addContent, rules)
            await expect(rules.ruleTexts).toHaveText([`keyword:${KEYWORD}`])
            await expect(rules.missingTagBadges).toHaveCount(0)
            await expect(rules.ruleEnabledSwitches).toBeChecked()
            await rules.closeButton.click()
            await expect(rules.dialog).toBeHidden()

            await addContent.importUrls(KEFIR)
            const kefir = await waitForSaved(backend, account, KEFIR)
            await expect(
                addContent.cardTag(kefir.metadata.title!, probiotics.name),
            ).toBeVisible({ timeout: 120_000 })
            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([
                probiotics.id,
            ])
            await browser.reload()
            await expect(
                addContent.cardTag(kefir.metadata.title!, probiotics.name),
            ).toBeVisible()
        },
    )

    test(
        'a rule that loses its only tag is switched off, flagged, cannot be switched on and does not run',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const fermented = await tagContent(account, 'Fermented foods', [])
            const dairy = await tagContent(account, 'Dairy', [])
            const rule = await createKeywordRule(account, fermented.id, KEYWORD)
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const appShell = new AppShellPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            const tags = new TagFilterListPageObject(screen)
            await library.goto()

            await tags.chooseAction(fermented.name, 'Delete')
            await tags.confirmDelete()

            await expect(tags.row(fermented.name)).toBeHidden()
            await expect
                .poll(async () => rulesOf(backend, account))
                .toEqual([
                    {
                        id: rule.id,
                        tag_id: null,
                        add_tag_ids: [],
                        enabled: false,
                        missing_tag: true,
                    },
                ])
            await openRules(addContent, rules)
            await expect(rules.ruleTexts).toHaveText([`keyword:${KEYWORD}`])
            await expect(rules.missingTagBadges).toHaveCount(1)
            await expect(rules.ruleEnabledSwitches).not.toBeChecked()
            await browser.reload()
            await expect(appShell.accountMenuButton).toBeEnabled()
            await openRules(addContent, rules)
            await expect(rules.missingTagBadges).toHaveCount(1)
            await expect(rules.ruleEnabledSwitches).not.toBeChecked()

            await rules.ruleEnabledSwitches.click()

            await expect(rules.errorAlert(MISSING_TAG_MESSAGE)).toBeVisible()
            await expect(rules.ruleEnabledSwitches).not.toBeChecked()
            expect(await rulesOf(backend, account)).toEqual([
                expect.objectContaining({ enabled: false, missing_tag: true }),
            ])
            await rules.closeButton.click()
            await expect(rules.dialog).toBeHidden()

            await addContent.importUrls(KEFIR)
            const kefir = await waitForSaved(backend, account, KEFIR)
            // "skipped": the save found no enabled rule to run.
            await expect
                .poll(
                    async () => autoTaggingStatusOf(backend, account, kefir.id),
                    {
                        timeout: 120_000,
                    },
                )
                .toBe('skipped')
            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([])
            await expect(addContent.card(kefir.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(kefir.metadata.title!, dairy.name),
            ).toBeHidden()
        },
    )

    test(
        'choosing a tag for a flagged rule clears the flag, and switched on it tags new saves again',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const fermented = await tagContent(account, 'Fermented foods', [])
            const dairy = await tagContent(account, 'Dairy', [])
            const rule = await createKeywordRule(account, fermented.id, KEYWORD)
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const appShell = new AppShellPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            const tags = new TagFilterListPageObject(screen)
            await library.goto()
            await tags.chooseAction(fermented.name, 'Delete')
            await tags.confirmDelete()
            await expect
                .poll(async () => rulesOf(backend, account))
                .toEqual([
                    expect.objectContaining({ id: rule.id, missing_tag: true }),
                ])
            await openRules(addContent, rules)
            await expect(rules.missingTagBadges).toHaveCount(1)
            await rules.selectRuleAt(0)
            await expect(rules.editRuleHeading).toBeVisible()
            await expect(rules.keywordField).toHaveValue(KEYWORD)
            await expect(rules.saveButton).toBeDisabled()

            await rules.addRuleTag(dairy.name)
            await rules.saveButton.click()
            await rules.saveMenuItem('Only future saves').click()

            await expect(rules.rulesListHeading).toBeVisible()
            await expect(rules.missingTagBadges).toHaveCount(0)
            await expect
                .poll(async () => rulesOf(backend, account))
                .toEqual([
                    {
                        id: rule.id,
                        tag_id: dairy.id,
                        add_tag_ids: [dairy.id],
                        enabled: false,
                        missing_tag: false,
                    },
                ])
            await rules.ruleEnabledSwitches.click()
            await expect(rules.ruleEnabledSwitches).toBeChecked()
            await expect(rules.errorAlert(MISSING_TAG_MESSAGE)).toBeHidden()
            await expect
                .poll(async () => rulesOf(backend, account))
                .toEqual([
                    expect.objectContaining({ id: rule.id, enabled: true }),
                ])
            await browser.reload()
            await expect(appShell.accountMenuButton).toBeEnabled()
            await openRules(addContent, rules)
            await expect(rules.missingTagBadges).toHaveCount(0)
            await expect(rules.ruleEnabledSwitches).toBeChecked()
            await rules.closeButton.click()
            await expect(rules.dialog).toBeHidden()

            await addContent.importUrls(KEFIR)
            const kefir = await waitForSaved(backend, account, KEFIR)
            await expect(
                addContent.cardTag(kefir.metadata.title!, dairy.name),
            ).toBeVisible({ timeout: 120_000 })
            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([
                dairy.id,
            ])
            await browser.reload()
            await expect(
                addContent.cardTag(kefir.metadata.title!, dairy.name),
            ).toBeVisible()
        },
    )
})

/**
 * Opens the rule designer from Add content → Auto-Tagging rule and picks the
 * tag. A tag's "Add Rule" (`openAddRule`) resets the designer when its load
 * ends after the first edits (memex-7oc); this entry does not.
 */
async function openNewRule(
    addContent: AddContentPageObject,
    rules: AutoTaggingPageObject,
    tagName: string,
): Promise<void> {
    await addContent.openAutoTagging()
    await expect(rules.addRuleHeading).toBeVisible()
    await rules.addRuleTag(tagName)
}

/**
 * Opens the rules list from Add content → Auto-Tagging rule. A tag's
 * "Add Rule" (`openRulesList`) can reopen the designer when its load ends
 * after "Back to rules" (memex-7oc); this entry has no such race.
 */
async function openRules(
    addContent: AddContentPageObject,
    rules: AutoTaggingPageObject,
): Promise<void> {
    await addContent.openAutoTagging()
    await expect(rules.addRuleHeading).toBeVisible()
    await rules.backToRulesButton.click()
    await expect(rules.rulesListHeading).toBeVisible()
}

async function rulesOf(
    backend: BackendProbe,
    account: TestAccount,
): Promise<RuleRow[]> {
    return backend.rows<RuleRow>(account, 'user_auto_tagging_rules', {
        select: 'id,tag_id,add_tag_ids,enabled,missing_tag',
    })
}

async function autoTaggingStatusOf(
    backend: BackendProbe,
    account: TestAccount,
    contentId: string,
): Promise<string> {
    const rows = await backend.rows<{ auto_tagging_status: string | null }>(
        account,
        'content_processing_requests',
        {
            select: 'auto_tagging_status',
            content_entity_id: `eq.${contentId}`,
        },
    )
    return rows.map((row) => row.auto_tagging_status).join(',')
}

/** The account's saved entity of a link, once the save has stored it. */
async function waitForSaved(
    backend: BackendProbe,
    account: TestAccount,
    url: string,
): Promise<SavedEntity> {
    const normalized = url.replace(/^https:\/\//, '')
    let found: SavedEntity | undefined
    await expect
        .poll(
            async () => {
                const entries = await backend.rows<{ content_id: string }>(
                    account,
                    'user_content_entities',
                    { select: 'content_id' },
                )
                if (entries.length === 0) return null
                const entities = await backend.rows<SavedEntity>(
                    account,
                    'content_entities',
                    {
                        select: 'id,metadata',
                        id: `in.(${entries.map((entry) => entry.content_id).join(',')})`,
                    },
                )
                found = entities.find(
                    (entity) =>
                        entity.metadata.normalized_url === normalized &&
                        entity.metadata.title != null,
                )
                return found?.id ?? null
            },
            { timeout: 120_000 },
        )
        .not.toBeNull()
    return found!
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
