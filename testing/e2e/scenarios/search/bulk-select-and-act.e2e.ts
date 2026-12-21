import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { TagPickerPageObject } from '../../page-objects/tag-picker-page-object.ts'

// User input.
const TAG = 'Reading list'

describe('bulk select and act', () => {
    test('tags two selected items, and only those', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const {
            account,
            pages: [a, b, c, d],
        } = await accounts.copy('libraryFour')
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const tagPicker = new TagPickerPageObject(screen)
        await library.goto()
        await expect(library.card(d!.title!)).toBeVisible()

        await library.selectCard(a!.title!)
        await library.selectCard(c!.title!)
        await library.chooseSelectionAction(2, 'Add Tags')
        await tagPicker.createTagByEnter(TAG)
        await tagPicker.close()

        await expect(library.card(a!.title!)).toContainText(TAG)
        await expect(library.card(c!.title!)).toContainText(TAG)
        await expect(library.card(b!.title!)).not.toContainText(TAG)
        await expect(library.card(d!.title!)).not.toContainText(TAG)
        const tags = await backend.rows<{ id: string }>(account, 'user_tags', {
            name: `eq.${TAG}`,
        })
        expect(tags).toHaveLength(1)
        await expect
            .poll(async () =>
                (
                    await backend.rows<{ content_entity_id: string }>(
                        account,
                        'user_content_entity_tags',
                        { tag_id: `eq.${tags[0]!.id}` },
                    )
                )
                    .map((row) => row.content_entity_id)
                    .sort(),
            )
            .toEqual([a!.id, c!.id].sort())
        await browser.reload()
        await expect(library.card(a!.title!)).toContainText(TAG)
        await expect(library.card(c!.title!)).toContainText(TAG)
    })

    test('deletes two selected items after confirmation, and leaves the rest', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const {
            account,
            pages: [a, b, c, d],
        } = await accounts.copy('libraryFour')
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.card(d!.title!)).toBeVisible()

        await library.selectCard(b!.title!)
        await library.selectCard(d!.title!)
        await library.chooseSelectionAction(2, 'Delete')
        await expect(library.deleteConfirmation).toContainText(
            'Do you really want to delete 2 items?',
        )
        await library.confirmDelete()

        await expect(library.card(a!.title!)).toBeVisible()
        await expect(library.card(c!.title!)).toBeVisible()
        await expect(library.card(b!.title!)).toBeHidden()
        await expect(library.card(d!.title!)).toBeHidden()
        await expect
            .poll(async () =>
                (
                    await backend.rows<{ content_id: string }>(
                        account,
                        'user_content_entities',
                        { select: 'content_id' },
                    )
                )
                    .map((row) => row.content_id)
                    .sort(),
            )
            .toEqual([a!.id, c!.id].sort())
        await browser.reload()
        await expect(library.card(a!.title!)).toBeVisible()
        await expect(library.card(b!.title!)).toBeHidden()
        await expect(library.card(d!.title!)).toBeHidden()
    })

    test('keeps everything when the bulk delete is cancelled', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const {
            account,
            pages: [a, b, , d],
        } = await accounts.copy('libraryFour')
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.card(d!.title!)).toBeVisible()

        await library.selectCard(a!.title!)
        await library.selectCard(b!.title!)
        await library.chooseSelectionAction(2, 'Delete')
        await library.cancelDelete()

        await expect(library.deleteConfirmation).toBeHidden()
        await expect(library.card(a!.title!)).toBeVisible()
        await expect(library.card(b!.title!)).toBeVisible()
        await expect(library.selectionButton(2)).toBeVisible()
        expect(
            await backend.rows(account, 'user_content_entities', {
                select: 'id',
            }),
        ).toHaveLength(4)
    })

    test('keeps the selection after a reload, shows only it, and clears it', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const {
            account,
            pages: [a, b, c, d],
        } = await accounts.seeded('libraryFour')
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.card(d!.title!)).toBeVisible()
        await library.selectCard(a!.title!)
        await library.selectCard(c!.title!)

        await browser.reload()
        await expect(library.selectionButton(2)).toBeVisible()
        await library.chooseSelectionAction(2, 'Show selected')

        await expect(library.card(a!.title!)).toBeVisible()
        await expect(library.card(c!.title!)).toBeVisible()
        await expect(library.card(b!.title!)).toBeHidden()
        await expect(library.card(d!.title!)).toBeHidden()

        await library.chooseSelectionAction(2, 'Clear Selection')
        await expect(library.deleteConfirmation).toContainText(
            'Clear 2 selected items?',
        )
        await library.dialogButton('Clear').click()

        await expect(library.selectionButton(2)).toBeHidden()
        await expect(library.card(b!.title!)).toBeVisible()
        await expect(library.card(d!.title!)).toBeVisible()
    })
})
