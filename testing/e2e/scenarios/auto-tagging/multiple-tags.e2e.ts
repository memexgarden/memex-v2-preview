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
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// A real public page, checked against the live rendered page and its
// wikitext on 2026-12-15: the Kefir article contains both "lactobacillus"
// (15 times) and "fermented" (20 times). Its title is read from what Memex
// fetched, never written here.
const KEFIR = 'https://en.wikipedia.org/wiki/Kefir'

interface SavedEntity {
    id: string
    metadata: { title?: string; normalized_url?: string }
}

describe('several tags on one new save', () => {
    test(
        'applies both tags of one rule and the tag of a second matching rule',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const fermented = await tagContent(account, 'Fermented foods', [])
            const dairy = await tagContent(account, 'Dairy', [])
            const probiotics = await tagContent(account, 'Probiotics', [])
            await createKeywordRule(account, probiotics.id, 'fermented')
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()

            await rules.openAddRule(fermented.name)
            await rules.addRuleTag(dairy.name)
            await rules.chooseCondition('Keyword')
            await rules.keywordField.fill('lactobacillus')
            await rules.saveButton.click()
            await rules.saveMenuItem('Only future saves').click()
            await expect(rules.rulesListHeading).toBeVisible()
            await expect
                .poll(async () =>
                    (
                        await backend.rows<{ add_tag_ids: string[] }>(
                            account,
                            'user_auto_tagging_rules',
                            {
                                select: 'add_tag_ids',
                                tag_id: `eq.${fermented.id}`,
                            },
                        )
                    ).map((rule) => [...rule.add_tag_ids].sort()),
                )
                .toEqual([[fermented.id, dairy.id].sort()])
            await rules.closeButton.click()
            await expect(rules.dialog).toBeHidden()
            await addContent.importUrls(KEFIR)
            const kefir = await waitForSaved(backend, account, KEFIR)
            const title = kefir.metadata.title!

            for (const tag of [fermented, dairy, probiotics]) {
                await expect(addContent.cardTag(title, tag.name)).toBeVisible({
                    timeout: 120_000,
                })
            }
            expect(await tagIdsOf(backend, account, kefir.id)).toEqual(
                [fermented.id, dairy.id, probiotics.id].sort(),
            )
            await browser.reload()
            for (const tag of [fermented, dairy, probiotics]) {
                await expect(addContent.cardTag(title, tag.name)).toBeVisible()
            }
        },
    )

    test(
        'keeps the tag chosen while saving next to the auto tag',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const fermented = await tagContent(account, 'Fermented foods', [])
            const drinks = await tagContent(account, 'Drinks', [])
            await createKeywordRule(account, fermented.id, 'lactobacillus')
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            await addContent.goto()
            await addContent.openAddUrls()
            await addContent.urlsField.fill(KEFIR)

            await addContent.pickTag(drinks.name)
            await expect(addContent.chosenTag(drinks.name)).toBeVisible()
            await addContent.importButton.click()

            const kefir = await waitForSaved(backend, account, KEFIR)
            const title = kefir.metadata.title!
            for (const tag of [drinks, fermented]) {
                await expect(addContent.cardTag(title, tag.name)).toBeVisible({
                    timeout: 120_000,
                })
            }
            await expect
                .poll(async () => tagIdsOf(backend, account, kefir.id))
                .toEqual([drinks.id, fermented.id].sort())
            await browser.reload()
            for (const tag of [drinks, fermented]) {
                await expect(addContent.cardTag(title, tag.name)).toBeVisible()
            }
        },
    )
})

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
