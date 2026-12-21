import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type BackendProbe,
    createView,
    deleteView,
    enablePrivateBetaFeature,
    signIn,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { ShareDisplayNameGatePageObject } from '../../page-objects/share-display-name-gate-page-object.ts'
import { ViewShareDialogPageObject } from '../../page-objects/view-share-dialog-page-object.ts'

const VIEW_TITLE = 'Bread reading'
// The name the person types into the gate (user input, not content data).
const DISPLAY_NAME = 'Ada Baker'

interface PublicProfileRow {
    user_id: string
    display_name: string | null
}

interface SharedResourceRow {
    id: string
    access_mode: string
}

describe('share a view without a display name', () => {
    test('asks for a display name, saves it, then creates the link', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        // An account that never gave a name.
        const owner = await accounts.create({ name: '' })
        await enablePrivateBetaFeature(owner, 'sharingViews')
        const view = await createView(owner, VIEW_TITLE, { type: 'library' })
        try {
            await signIn(app, browser, owner)
            const library = new LibraryPageObject(app, screen)
            const sharing = new ViewShareDialogPageObject(app, screen)
            const gate = new ShareDisplayNameGatePageObject(app, screen)
            await library.goto()
            await sharing.openShareDialog(VIEW_TITLE)

            await sharing.createLinkButton.click()

            await expect(gate.dialog).toBeVisible()
            await gate.displayNameField.fill(DISPLAY_NAME)
            await expect(gate.displayNameField).toHaveValue(DISPLAY_NAME)
            await gate.saveButton.click()
            await expect(gate.displayNameField).toHaveValue(DISPLAY_NAME)

            await expect(gate.dialog).toBeHidden()
            await expect(sharing.linkAddresses).toHaveCount(1)
            await expect
                .poll(
                    async () =>
                        (await profileRows(backend, owner))[0]?.display_name,
                )
                .toBe(DISPLAY_NAME)
            await expect
                .poll(
                    async () =>
                        (await linkRows(backend, owner, view.id)).length,
                )
                .toBe(1)
        } finally {
            await deleteView(owner, view.id)
        }
    })

    test('refuses an empty name and keeps the view unshared', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const owner = await accounts.create({ name: '' })
        await enablePrivateBetaFeature(owner, 'sharingViews')
        const view = await createView(owner, VIEW_TITLE, { type: 'library' })
        try {
            await signIn(app, browser, owner)
            const library = new LibraryPageObject(app, screen)
            const sharing = new ViewShareDialogPageObject(app, screen)
            const gate = new ShareDisplayNameGatePageObject(app, screen)
            await library.goto()
            await sharing.openShareDialog(VIEW_TITLE)
            await sharing.createLinkButton.click()
            await expect(gate.dialog).toBeVisible()

            // Only spaces: the name is empty once trimmed.
            await gate.displayNameField.fill('   ')
            await gate.saveButton.click()

            await expect(
                gate.message('Display name is required to share.'),
            ).toBeVisible()
            await expect(gate.dialog).toBeVisible()
            expect(await linkRows(backend, owner, view.id)).toEqual([])
            expect(
                (await profileRows(backend, owner))[0]?.display_name ?? null,
            ).toBeNull()
        } finally {
            await deleteView(owner, view.id)
        }
    })

    test('cancel closes the gate and creates no link', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const owner = await accounts.create({ name: '' })
        await enablePrivateBetaFeature(owner, 'sharingViews')
        const view = await createView(owner, VIEW_TITLE, { type: 'library' })
        try {
            await signIn(app, browser, owner)
            const library = new LibraryPageObject(app, screen)
            const sharing = new ViewShareDialogPageObject(app, screen)
            const gate = new ShareDisplayNameGatePageObject(app, screen)
            await library.goto()
            await sharing.openShareDialog(VIEW_TITLE)
            await sharing.createLinkButton.click()
            await expect(gate.dialog).toBeVisible()

            await gate.cancelButton.click()

            await expect(gate.dialog).toBeHidden()
            await expect(sharing.linkAddresses).toHaveCount(0)
            expect(await linkRows(backend, owner, view.id)).toEqual([])
            expect(
                (await profileRows(backend, owner))[0]?.display_name ?? null,
            ).toBeNull()
        } finally {
            await deleteView(owner, view.id)
        }
    })

    test('an account with a display name shares without the gate', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const owner = await accounts.create({ name: DISPLAY_NAME })
        await enablePrivateBetaFeature(owner, 'sharingViews')
        const view = await createView(owner, VIEW_TITLE, { type: 'library' })
        try {
            await signIn(app, browser, owner)
            const library = new LibraryPageObject(app, screen)
            const sharing = new ViewShareDialogPageObject(app, screen)
            const gate = new ShareDisplayNameGatePageObject(app, screen)
            await library.goto()
            await sharing.openShareDialog(VIEW_TITLE)

            await sharing.createLinkButton.click()

            await expect(sharing.linkAddresses).toHaveCount(1)
            await expect(gate.dialog).toBeHidden()
            await expect
                .poll(
                    async () =>
                        (await linkRows(backend, owner, view.id)).length,
                )
                .toBe(1)
        } finally {
            await deleteView(owner, view.id)
        }
    })
})

async function profileRows(
    backend: BackendProbe,
    owner: TestAccount,
): Promise<PublicProfileRow[]> {
    return backend.rows<PublicProfileRow>(owner, 'user_public_profiles', {
        select: 'user_id,display_name',
        user_id: `eq.${owner.id}`,
    })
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
