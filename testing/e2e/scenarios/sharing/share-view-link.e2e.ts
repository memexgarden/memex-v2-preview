import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type BackendProbe,
    createView,
    deleteView,
    enablePrivateBetaFeature,
    savePage,
    signIn,
    switchAccount,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { ViewShareDialogPageObject } from '../../page-objects/view-share-dialog-page-object.ts'

// A real public page; its title is the one Wikipedia serves.
const PAGE_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const PAGE_TITLE = 'Sourdough - Wikipedia'
const VIEW_TITLE = 'Bread reading'

interface SharedResourceRow {
    id: string
    access_mode: string
}

describe('share a view by link', () => {
    test('creates a read link that another account opens', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const owner = await accounts.create({ name: 'Ada Baker' })
        const recipient = await accounts.create({ name: 'Ben Reader' })
        await enablePrivateBetaFeature(owner, 'sharingViews')
        await savePage(owner, PAGE_URL)
        const view = await createView(owner, VIEW_TITLE, { type: 'library' })
        try {
            await signIn(app, browser, owner)
            const library = new LibraryPageObject(app, screen)
            const sharing = new ViewShareDialogPageObject(app, screen)
            await library.goto()
            await sharing.openShareDialog(VIEW_TITLE)
            await expect(sharing.noLinksMessage).toBeVisible()
            await expect(sharing.permissionSelect).toHaveText('Read Access')

            await sharing.createLinkButton.click()

            await expect(sharing.linkAddresses).toHaveCount(1)
            await expect(sharing.noLinksMessage).toBeHidden()
            await expect
                .poll(async () => linkRows(backend, owner, view.id))
                .toEqual([
                    expect.objectContaining({ access_mode: 'public_link' }),
                ])
            const address = await linkAddress(sharing)
            expect(address.pathname).toBe(`/views/${view.id}`)

            await switchAccount(app, browser, recipient)
            await app.open(`${address.pathname}${address.search}`)

            await expect(library.card(PAGE_TITLE)).toBeVisible()
        } finally {
            await deleteView(owner, view.id)
        }
    })

    test('creates a collaboration link', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const owner = await accounts.create({ name: 'Ada Baker' })
        await enablePrivateBetaFeature(owner, 'sharingViews')
        const view = await createView(owner, VIEW_TITLE, { type: 'library' })
        try {
            await signIn(app, browser, owner)
            const library = new LibraryPageObject(app, screen)
            const sharing = new ViewShareDialogPageObject(app, screen)
            await library.goto()
            await sharing.openShareDialog(VIEW_TITLE)

            await sharing.choosePermission('Collaboration Access')
            await sharing.createLinkButton.click()

            await expect(sharing.linkAddresses).toHaveCount(1)
            await expect
                .poll(async () => linkRows(backend, owner, view.id))
                .toEqual([
                    expect.objectContaining({
                        access_mode: 'public_link_contribute',
                    }),
                ])
        } finally {
            await deleteView(owner, view.id)
        }
    })

    test('revokes a link, and the link no longer opens the view', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const owner = await accounts.create({ name: 'Ada Baker' })
        const recipient = await accounts.create({ name: 'Ben Reader' })
        await enablePrivateBetaFeature(owner, 'sharingViews')
        await savePage(owner, PAGE_URL)
        const view = await createView(owner, VIEW_TITLE, { type: 'library' })
        try {
            await signIn(app, browser, owner)
            const library = new LibraryPageObject(app, screen)
            const sharing = new ViewShareDialogPageObject(app, screen)
            await library.goto()
            await sharing.openShareDialog(VIEW_TITLE)
            await sharing.createLinkButton.click()
            await expect(sharing.linkAddresses).toHaveCount(1)
            const address = await linkAddress(sharing)

            await sharing.removeLinkButtons.click()
            await expect(sharing.removeConfirmation).toContainText(
                'Everyone using it will lose access to this View',
            )
            await sharing.confirmRemoveLink()

            await expect(sharing.noLinksMessage).toBeVisible()
            await expect
                .poll(async () => linkRows(backend, owner, view.id))
                .toEqual([])
            await switchAccount(app, browser, recipient)
            await app.open(`${address.pathname}${address.search}`)
            // The refusal shows as the app's raw search error (reported as a
            // product issue: a 500 instead of an "unavailable" message).
            await expect(
                sharing.viewMessage(/View access not granted/),
            ).toBeVisible()
            await expect(library.card(PAGE_TITLE)).toBeHidden()
        } finally {
            await deleteView(owner, view.id)
        }
    })

    test('keeps the link when the removal is cancelled', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const owner = await accounts.create({ name: 'Ada Baker' })
        await enablePrivateBetaFeature(owner, 'sharingViews')
        const view = await createView(owner, VIEW_TITLE, { type: 'library' })
        try {
            await signIn(app, browser, owner)
            const library = new LibraryPageObject(app, screen)
            const sharing = new ViewShareDialogPageObject(app, screen)
            await library.goto()
            await sharing.openShareDialog(VIEW_TITLE)
            await sharing.createLinkButton.click()
            await expect(sharing.linkAddresses).toHaveCount(1)

            await sharing.removeLinkButtons.click()
            await sharing.cancelRemoveLink()

            await expect(sharing.removeConfirmation).toBeHidden()
            await expect(sharing.linkAddresses).toHaveCount(1)
            expect((await linkRows(backend, owner, view.id)).length).toBe(1)
        } finally {
            await deleteView(owner, view.id)
        }
    })

    test('lists an active link after a reload, so the owner can copy or revoke it', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const owner = await accounts.create({ name: 'Ada Baker' })
        await enablePrivateBetaFeature(owner, 'sharingViews')
        const view = await createView(owner, VIEW_TITLE, { type: 'library' })
        try {
            await signIn(app, browser, owner)
            const library = new LibraryPageObject(app, screen)
            const appShell = new AppShellPageObject(app, screen)
            const sharing = new ViewShareDialogPageObject(app, screen)
            await library.goto()
            await sharing.openShareDialog(VIEW_TITLE)
            await sharing.createLinkButton.click()
            await expect(sharing.linkAddresses).toHaveCount(1)
            await expect
                .poll(
                    async () =>
                        (await linkRows(backend, owner, view.id)).length,
                )
                .toBe(1)

            await browser.reload()
            await expect(appShell.accountMenuButton).toBeEnabled()
            await expect(appShell.accountMenuButton).toBeEnabled()
            await sharing.openShareDialog(VIEW_TITLE)

            await expect(sharing.linkAddresses).toHaveCount(1)
            await expect(sharing.noLinksMessage).toBeHidden()
        } finally {
            await deleteView(owner, view.id)
        }
    })
})

async function linkAddress(sharing: ViewShareDialogPageObject): Promise<URL> {
    const text = await sharing.linkAddresses.textContent()
    return new URL((text ?? '').trim())
}

async function linkRows(
    backend: BackendProbe,
    owner: TestAccount,
    viewId: string,
): Promise<SharedResourceRow[]> {
    return backend.rows<SharedResourceRow>(owner, 'shared_resources', {
        select: 'id,access_mode',
        access_mode: 'in.(public_link,public_link_contribute)',
        or: `(view_id.eq.${viewId},resource_id.eq.${viewId})`,
    })
}
