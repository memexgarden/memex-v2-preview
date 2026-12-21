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
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages. "lactobacillus" occurs in the Kefir and Yogurt articles
// and not in the Croissant article (checked against the live pages on
// 2026-12-08).
const KEYWORD = 'lactobacillus'
const MATCHING_URLS = [
    'https://en.wikipedia.org/wiki/Kefir',
    'https://en.wikipedia.org/wiki/Yogurt',
]
const OTHER_URL = 'https://en.wikipedia.org/wiki/Croissant'
// The Save menu choice with the app's scan count for the three saved pages.
const FULL_LIBRARY_SCANS_3 = 'Apply to full library Scans 3 items'

describe('apply a keyword rule to the library', () => {
    test(
        'shows how many library items it scans and tags only the matching ones',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const [kefir, yogurt, croissant] = await savePages(account, [
                ...MATCHING_URLS,
                OTHER_URL,
            ])
            const tag = await tagContent(account, 'Fermented foods', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await rules.openAddRule(tag.name)
            await rules.chooseCondition('Keyword')
            await rules.keywordField.fill(KEYWORD)

            await rules.saveButton.click()
            // The menu names how many library items the backfill scans: all
            // three saved pages, not only the matching ones.
            const fullLibrary = rules.saveMenuItem(FULL_LIBRARY_SCANS_3)
            await expect(fullLibrary).toBeEnabled({ timeout: 30_000 })
            await fullLibrary.click()

            await expect
                .poll(
                    async () => ({
                        kefir: await tagIdsOf(backend, account, kefir!.id),
                        yogurt: await tagIdsOf(backend, account, yogurt!.id),
                        croissant: await tagIdsOf(
                            backend,
                            account,
                            croissant!.id,
                        ),
                    }),
                    { timeout: 120_000, interval: 3_000 },
                )
                .toEqual({ kefir: [tag.id], yogurt: [tag.id], croissant: [] })
            await library.goto()
            await expect(library.cardTag(kefir!.title!, tag.name)).toBeVisible()
            await expect(
                library.cardTag(yogurt!.title!, tag.name),
            ).toBeVisible()
            await expect(
                library.cardTag(croissant!.title!, tag.name),
            ).toBeHidden()
        },
    )
})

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
