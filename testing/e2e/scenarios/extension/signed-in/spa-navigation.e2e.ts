import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'
import { openRibbon } from '../../../extension/helpers.ts'

const SAVED_TITLE_SQL = `
    select ce.metadata->>'title' as title
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2`

const SAVED_PAGES_SQL = `
    select ce.metadata->>'url' as url, ce.metadata->>'title' as title
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' like 'https://react.dev/learn%'
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`

test('after an in-app navigation on a single-page site, saving saves the page the person now reads', async ({
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const params = [signedInExtension.id]
    expect(await extensionDb.query(SAVED_PAGES_SQL, params)).toHaveLength(0)

    // react.dev routes on the client: the link changes the URL without a page load.
    await extension.openWebsite(browser, 'https://react.dev/learn')
    await screen.getByRole('link', 'Thinking in React').first().tap()
    await browser.waitForURL('https://react.dev/learn/thinking-in-react')
    await expect(
        screen.getByRole('heading', { name: 'Thinking in React', level: 1 }),
    ).toBeVisible()
    const liveTitle = await browser.title()

    const ribbon = await openRibbon(browser, extension)
    await ribbon.savePage.tap()
    await expect(ribbon.saved).toBeVisible()

    // Persisted: the page after the navigation, not the one the person started on.
    await expect
        .poll(async () =>
            (
                await extensionDb.query<{ url: string }>(
                    SAVED_PAGES_SQL,
                    params,
                )
            ).map((row) => row.url),
        )
        .toEqual(['https://react.dev/learn/thinking-in-react'])

    expect(
        (
            await extensionDb.query<{ title: string }>(SAVED_TITLE_SQL, [
                signedInExtension.id,
                'https://react.dev/learn/thinking-in-react',
            ])
        ).map((row) => row.title),
    ).toEqual([liveTitle])
})
