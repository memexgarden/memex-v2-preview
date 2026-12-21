import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    signIn,
    tagContent,
    testWithViews as test,
} from '../../fixtures.ts'
import { FilterSidebarPageObject } from '../../page-objects/filter-sidebar-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'
import { ViewEditorPageObject } from '../../page-objects/view-editor-page-object.ts'

// Real public pages; titles come from the live save. View and tag names are
// user input.
const PAGES = [
    'https://en.wikipedia.org/wiki/Photosynthesis',
    'https://en.wikipedia.org/wiki/Tardigrade',
]

interface ViewRow {
    id: string
    title: string
    scope: { version: number; expression: unknown }
}

describe('create a view', () => {
    test('saves a tag rule as a view that lists only tagged pages, also after a reload', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
        viewOwners,
    }) => {
        const {
            account,
            pages: [photosynthesis, tardigrade],
        } = await accounts.copy('library', { urls: PAGES })
        viewOwners.track(account)
        const tag = await tagContent(account, 'Biology', [photosynthesis!.id])
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const sidebar = new FilterSidebarPageObject(app, screen)
        const editor = new ViewEditorPageObject(app, screen)
        await library.goto()
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        expect(
            await backend.rows(account, 'views', { title: 'eq.Reading' }),
        ).toHaveLength(0)

        await sidebar.startNewView()
        await editor.setName('Reading')
        await editor.addCondition('Tag')
        await editor.chooseTag('Biology')
        await editor.createButton.click()

        await expect(editor.dialog).toBeHidden()
        await expect(sidebar.viewRow('Reading')).toBeVisible()
        await sidebar.selectView('Reading')
        await expect(library.card(photosynthesis!.title!)).toBeVisible()
        await expect(library.card(tardigrade!.title!)).toBeHidden()
        const views = await backend.rows<ViewRow>(account, 'views', {
            title: 'eq.Reading',
        })
        expect(views).toHaveLength(1)
        expect(JSON.stringify(views[0]!.scope.expression)).toContain(tag.id)
        await browser.reload()
        await sidebar.openViews()
        await expect(sidebar.viewRow('Reading')).toBeVisible()
    })

    test('cannot be created without a name', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
        viewOwners,
    }) => {
        const { account } = await accounts.copy('library', {
            urls: [PAGES[0]!],
        })
        viewOwners.track(account)
        await signIn(app, browser, account)
        const sidebar = new FilterSidebarPageObject(app, screen)
        const editor = new ViewEditorPageObject(app, screen)
        const library = new LibraryPageObject(app, screen)
        await library.goto()

        await sidebar.startNewView()
        await editor.setName('')
        await editor.addCondition('Keyword')
        await editor.keywordField.fill('photosynthesis')

        await expect(editor.createButton).toBeDisabled()
        await editor.setName(' ')
        await expect(editor.createButton).toBeDisabled()
        await editor.setName('R')
        await expect(editor.createButton).toBeEnabled()
        expect(
            await backend.rows(account, 'views', { select: 'id' }),
        ).toHaveLength(0)
    })

    test('saves a keyword rule, and the view lists only pages with the word', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
        viewOwners,
    }) => {
        const {
            account,
            pages: [photosynthesis, tardigrade],
        } = await accounts.copy('library', { urls: PAGES })
        viewOwners.track(account)
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const sidebar = new FilterSidebarPageObject(app, screen)
        const editor = new ViewEditorPageObject(app, screen)
        await library.goto()
        // The library is indexed once the word finds its page.
        await library.searchUntilShown('cryptobiosis', tardigrade!.title!)
        await library.clearSearch()

        await sidebar.startNewView()
        await editor.setName('Water bears')
        await editor.addCondition('Keyword')
        await editor.keywordField.fill('cryptobiosis')
        await editor.createButton.click()

        await expect(editor.dialog).toBeHidden()
        await sidebar.selectView('Water bears')
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        await expect(library.card(photosynthesis!.title!)).toBeHidden()
        const views = await backend.rows<ViewRow>(account, 'views', {
            title: 'eq.Water bears',
        })
        expect(views).toHaveLength(1)
        expect(JSON.stringify(views[0]!.scope.expression)).toContain(
            'cryptobiosis',
        )
    })
})
