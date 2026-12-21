import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    createView,
    savePages,
    signIn,
    tagContent,
    testWithViews as test,
} from '../../fixtures.ts'
import { FilterSidebarPageObject } from '../../page-objects/filter-sidebar-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages; titles come from the live save. Names are user input.
const PAGES = [
    'https://en.wikipedia.org/wiki/Photosynthesis',
    'https://en.wikipedia.org/wiki/Tardigrade',
]

describe('open a view by its link', () => {
    test('selects my view and lists only its content', async ({
        app,
        browser,
        screen,
        accounts,
        viewOwners,
    }) => {
        const account = await accounts.create()
        viewOwners.track(account)
        const [photosynthesis, tardigrade] = await savePages(account, PAGES)
        const tag = await tagContent(account, 'Plants', [photosynthesis!.id])
        const view = await createView(account, 'Green things', {
            type: 'tag',
            tagId: tag.id,
        })
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const sidebar = new FilterSidebarPageObject(app, screen)

        await library.openAddress(`/dashboard?viewId=${view.id}`)

        await expect(library.card(photosynthesis!.title!)).toBeVisible()
        await expect(library.card(tardigrade!.title!)).toBeHidden()
        await expect(sidebar.viewRow('Green things')).toHaveAttribute(
            'aria-selected',
            'true',
        )
    })

    test("shows nothing of another user's view, and keeps my library", async ({
        app,
        browser,
        screen,
        accounts,
        viewOwners,
    }) => {
        const me = await accounts.create()
        const owner = await accounts.create({ name: 'View Owner' })
        viewOwners.track(owner)
        const [mine] = await savePages(me, [PAGES[0]!])
        const [theirs] = await savePages(owner, [PAGES[1]!])
        const foreignView = await createView(owner, 'Private shelf', {
            type: 'library',
        })
        await signIn(app, browser, me)
        const library = new LibraryPageObject(app, screen)
        const sidebar = new FilterSidebarPageObject(app, screen)

        await library.openAddress(`/dashboard?viewId=${foreignView.id}`)

        await expect(library.card(mine!.title!)).toBeVisible()
        await expect(library.card(theirs!.title!)).toBeHidden()
        await expect(sidebar.viewRow('Private shelf')).toBeHidden()
    })
})
