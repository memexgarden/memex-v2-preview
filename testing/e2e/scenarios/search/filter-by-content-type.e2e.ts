import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { FilterSidebarPageObject } from '../../page-objects/filter-sidebar-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public items; titles come from the live save. The PDF is the arXiv
// paper "Attention Is All You Need" (arXiv:1706.03762v7).
const WEB_PAGE = 'https://en.wikipedia.org/wiki/Tardigrade'
const PDF = 'https://arxiv.org/pdf/1706.03762v7'

describe('filter by content type', () => {
    test('including PDFs lists only the PDF, excluding them only the web page, and clearing lists both', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('libraryPdf')
        const web = seeded.page(WEB_PAGE)
        const pdf = seeded.page(PDF)
        await signIn(app, browser, seeded.account)
        const library = new LibraryPageObject(app, screen)
        const sidebar = new FilterSidebarPageObject(app, screen)
        await library.goto()
        await expect(library.card(web!.title!)).toBeVisible()
        await expect(library.card(pdf!.title!)).toBeVisible()
        await sidebar.expandFilter('Content Types')

        await sidebar.contentTypeButton('PDFs').click()

        await expect(sidebar.contentTypeButton('PDFs')).toHaveAccessibleName(
            'Include PDFs',
        )
        await expect(library.card(pdf!.title!)).toBeVisible()
        await expect(library.card(web!.title!)).toBeHidden()

        // A second click turns the include into an exclude.
        await sidebar.contentTypeButton('PDFs').click()

        await expect(sidebar.contentTypeButton('PDFs')).toHaveAccessibleName(
            'Exclude PDFs',
        )
        await expect(library.card(web!.title!)).toBeVisible()
        await expect(library.card(pdf!.title!)).toBeHidden()

        await library.clearFiltersButton.click()

        await expect(library.card(web!.title!)).toBeVisible()
        await expect(library.card(pdf!.title!)).toBeVisible()
    })
})
