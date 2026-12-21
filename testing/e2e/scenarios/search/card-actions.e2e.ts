import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { TagPickerPageObject } from '../../page-objects/tag-picker-page-object.ts'

// Real public pages; titles come from the live save.
const PAGES = [
    'https://en.wikipedia.org/wiki/Photosynthesis',
    'https://en.wikipedia.org/wiki/Tardigrade',
]
// Tag names are what the user types.
const TAG = 'Field notes'

describe('result card actions', () => {
    test('tags one card from its actions menu, and the tag stays after a reload', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const {
            account,
            pages: [photosynthesis, tardigrade],
        } = await accounts.copy('library', { urls: PAGES })
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const tagPicker = new TagPickerPageObject(screen)
        await library.goto()
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        expect(
            await backend.rows(account, 'user_tags', { name: `eq.${TAG}` }),
        ).toHaveLength(0)

        await library.chooseCardAction(tardigrade!.title!, 'Tag')
        await tagPicker.createTagByEnter(TAG)
        await tagPicker.close()

        await expect(library.card(tardigrade!.title!)).toContainText(TAG)
        await expect(library.card(photosynthesis!.title!)).not.toContainText(
            TAG,
        )
        const tags = await backend.rows<{ id: string }>(account, 'user_tags', {
            name: `eq.${TAG}`,
        })
        expect(tags).toHaveLength(1)
        const links = await backend.rows<{ content_entity_id: string }>(
            account,
            'user_content_entity_tags',
            { tag_id: `eq.${tags[0]!.id}` },
        )
        expect(links.map((link) => link.content_entity_id)).toEqual([
            tardigrade!.id,
        ])
        await browser.reload()
        await expect(library.card(tardigrade!.title!)).toContainText(TAG)
    })

    test('deletes one card after confirmation, and it stays gone after a reload', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const {
            account,
            pages: [photosynthesis, tardigrade],
        } = await accounts.copy('library', { urls: PAGES })
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        const libraryRow = { content_id: `eq.${tardigrade!.id}` }
        expect(
            await backend.rows(account, 'user_content_entities', libraryRow),
        ).toHaveLength(1)

        await library.chooseCardAction(tardigrade!.title!, 'Delete')
        await library.confirmDelete()

        await expect(library.card(photosynthesis!.title!)).toBeVisible()
        await expect(library.card(tardigrade!.title!)).toBeHidden()
        await expect
            .poll(
                async () =>
                    (
                        await backend.rows(
                            account,
                            'user_content_entities',
                            libraryRow,
                        )
                    ).length,
            )
            .toBe(0)
        expect(
            await backend.rows(account, 'user_content_entities', {
                content_id: `eq.${photosynthesis!.id}`,
            }),
        ).toHaveLength(1)
        await browser.reload()
        await expect(library.card(photosynthesis!.title!)).toBeVisible()
        await expect(library.card(tardigrade!.title!)).toBeHidden()
    })

    test('keeps the card when the delete is cancelled', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const {
            account,
            pages: [, tardigrade],
        } = await accounts.copy('library', { urls: PAGES })
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.card(tardigrade!.title!)).toBeVisible()

        await library.chooseCardAction(tardigrade!.title!, 'Delete')
        await library.cancelDelete()

        await expect(library.card(tardigrade!.title!)).toBeVisible()
        await browser.reload()
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        expect(
            await backend.rows(account, 'user_content_entities', {
                content_id: `eq.${tardigrade!.id}`,
            }),
        ).toHaveLength(1)
    })
})
