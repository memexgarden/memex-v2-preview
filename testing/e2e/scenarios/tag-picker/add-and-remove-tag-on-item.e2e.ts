import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type BackendProbe,
    signIn,
    tagContent,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { TagPickerPageObject } from '../../page-objects/tag-picker-page-object.ts'

// A real public page; its title is the one Wikipedia serves.
const PAGE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const PAGE_TITLE = 'Sourdough - Wikipedia'

describe('tag a saved item from its card', () => {
    test('adds a tag, keeps it after a reload, and removes it again', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const {
            account,
            pages: [page],
        } = await accounts.copy('cooking', { urls: [PAGE_URL] })
        // Two tags exist; only one is put on the item.
        const baking = await tagContent(account, 'Baking', [])
        const other = await tagContent(account, 'Fermentation', [])
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        const picker = new TagPickerPageObject(screen)
        await library.goto()
        await expect(library.card(PAGE_TITLE)).toBeVisible()

        await library.chooseCardAction(PAGE_TITLE, 'Tag')
        await picker.search('Baking')
        await picker.toggleTag('Baking')
        await picker.close()

        await expect(library.cardTag(PAGE_TITLE, 'Baking')).toBeVisible()
        await expect
            .poll(async () => tagIdsOf(backend, account, page!.id))
            .toEqual([baking.id])
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await expect(library.cardTag(PAGE_TITLE, 'Baking')).toBeVisible()
        await expect(library.cardTag(PAGE_TITLE, 'Fermentation')).toBeHidden()

        await library.chooseCardAction(PAGE_TITLE, 'Tag')
        await picker.search('Baking')
        await picker.toggleTag('Baking')
        await picker.close()

        await expect(library.cardTag(PAGE_TITLE, 'Baking')).toBeHidden()
        await expect
            .poll(async () => tagIdsOf(backend, account, page!.id))
            .toEqual([])
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await expect(library.card(PAGE_TITLE)).toBeVisible()
        await expect(library.cardTag(PAGE_TITLE, 'Baking')).toBeHidden()
        // Both tags still exist; only the item's link was removed.
        const tags = await backend.rows<{ id: string }>(account, 'user_tags', {
            select: 'id',
            id: `in.(${baking.id},${other.id})`,
        })
        expect(tags.length).toBe(2)
    })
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
