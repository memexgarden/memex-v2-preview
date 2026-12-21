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

interface TagRow {
    id: string
    name: string
}

describe('create a tag while tagging an item', () => {
    test('creates a new tag with Enter, puts it on the item, and keeps it after a reload', async ({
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
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        const picker = new TagPickerPageObject(screen)
        await library.goto()
        await expect(library.card(PAGE_TITLE)).toBeVisible()

        await library.chooseCardAction(PAGE_TITLE, 'Tag')
        await picker.search('Bread baking')
        await expect(picker.createRow('Bread baking')).toBeVisible()
        await picker.searchField.press('Enter')
        await picker.close()

        await expect(library.cardTag(PAGE_TITLE, 'Bread baking')).toBeVisible()
        await expect
            .poll(
                async () =>
                    (await tagsNamed(backend, account, 'Bread baking')).length,
            )
            .toBe(1)
        const [created] = await tagsNamed(backend, account, 'Bread baking')
        await expect
            .poll(async () => tagIdsOf(backend, account, page!.id))
            .toEqual([created!.id])
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await expect(library.cardTag(PAGE_TITLE, 'Bread baking')).toBeVisible()
        await library.chooseCardAction(PAGE_TITLE, 'Tag')
        await picker.search('Bread')
        await expect(picker.selectedTagRow('Bread baking')).toBeVisible()
    })

    test('trims spaces around a new name', async ({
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
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const picker = new TagPickerPageObject(screen)
        await library.goto()
        await expect(library.card(PAGE_TITLE)).toBeVisible()

        await library.chooseCardAction(PAGE_TITLE, 'Tag')
        await picker.createTagByEnter('  Starter  ')
        await picker.close()

        await expect(library.cardTag(PAGE_TITLE, 'Starter')).toBeVisible()
        await expect
            .poll(
                async () =>
                    (await tagIdsOf(backend, account, page!.id)).length,
            )
            .toBe(1)
        const [tagId] = await tagIdsOf(backend, account, page!.id)
        const rows = await backend.rows<TagRow>(account, 'user_tags', {
            select: 'id,name',
            id: `eq.${tagId}`,
        })
        expect(rows.map((row) => row.name)).toEqual(['Starter'])
    })

    test('offers the existing tag, not a duplicate, for the same name in other case', async ({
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
        const existing = await tagContent(account, 'Baking', [])
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const picker = new TagPickerPageObject(screen)
        await library.goto()
        await expect(library.card(PAGE_TITLE)).toBeVisible()

        await library.chooseCardAction(PAGE_TITLE, 'Tag')
        await picker.search('BAKING')
        await expect(picker.tagRow('Baking')).toBeVisible()
        await expect(picker.createRow('BAKING')).toBeHidden()
        await picker.searchField.press('Enter')
        await picker.close()

        await expect(library.cardTag(PAGE_TITLE, 'Baking')).toBeVisible()
        await expect
            .poll(async () => tagIdsOf(backend, account, page!.id))
            .toEqual([existing.id])
        const all = await backend.rows<TagRow>(account, 'user_tags', {
            select: 'id,name',
            type: 'eq.tag',
            name: 'ilike.baking',
        })
        expect(all.map((row) => row.id)).toEqual([existing.id])
    })

    test('creates nothing from an empty search', async ({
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
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        const picker = new TagPickerPageObject(screen)
        await library.goto()
        await expect(library.card(PAGE_TITLE)).toBeVisible()
        const before = await backend.rows(account, 'user_tags', {
            select: 'id',
            type: 'eq.tag',
        })

        await library.chooseCardAction(PAGE_TITLE, 'Tag')
        await picker.search('   ')
        await expect(picker.searchField).toBeVisible()
        await expect(picker.anyCreateRow).toBeHidden()
        await picker.searchField.press('Enter')
        await picker.close()

        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await expect(library.card(PAGE_TITLE)).toBeVisible()
        const after = await backend.rows(account, 'user_tags', {
            select: 'id',
            type: 'eq.tag',
        })
        expect(after.length).toBe(before.length)
        expect(await tagIdsOf(backend, account, page!.id)).toEqual([])
    })
})

async function tagsNamed(
    backend: BackendProbe,
    account: TestAccount,
    name: string,
): Promise<TagRow[]> {
    return backend.rows<TagRow>(account, 'user_tags', {
        select: 'id,name',
        type: 'eq.tag',
        name: `eq.${name}`,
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
