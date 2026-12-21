import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    signIn,
    test,
    type BackendProbe,
    type TestAccount,
} from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// A stable, non-political public article. "chlorophyll" occurs in its body
// and not in its title (checked against the text Memex indexed from the live
// page on 2026-12-08, see search/keyword-search.e2e.ts).
const PHOTOSYNTHESIS = 'https://en.wikipedia.org/wiki/Photosynthesis'
const BODY_WORD = 'chlorophyll'

async function savedTitle(
    backend: BackendProbe,
    account: TestAccount,
): Promise<string> {
    await expect
        .poll(
            async () =>
                (await backend.rows(account, 'user_content_entities')).length,
            {
                timeout: 90_000,
            },
        )
        .toBe(1)
    const [entry] = await backend.rows<{ content_id: string }>(
        account,
        'user_content_entities',
    )
    const [entity] = await backend.rows<{ metadata: { title?: string } }>(
        account,
        'content_entities',
        { id: `eq.${entry!.content_id}` },
    )
    return entity!.metadata.title!
}

describe('a page added from the dashboard', () => {
    test(
        'becomes findable by a word from its body',
        { timeout: 240_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            const library = new LibraryPageObject(app, screen)
            await addContent.goto()
            await expect(addContent.emptyLibraryMessage).toBeVisible()

            await addContent.importUrls(PHOTOSYNTHESIS)

            const title = await savedTitle(backend, account)
            expect(title).not.toMatch(new RegExp(BODY_WORD, 'i'))
            await library.searchUntilShown(BODY_WORD, title, 180_000)
            await expect(library.card(title)).toBeVisible()
            // A word the page does not contain finds nothing.
            await library.search('tardigrade')
            await expect(library.card(title)).toBeHidden()
        },
    )
})
