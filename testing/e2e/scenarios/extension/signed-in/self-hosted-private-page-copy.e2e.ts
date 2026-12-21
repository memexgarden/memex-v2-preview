import { expect } from 'e2e'
import {
    createExtensionTestAccount,
    savePageWithBrowserCopyAsAccount,
    test,
} from '../../../extension/fixtures.ts'
import { AddContentPageObject } from '../../../page-objects/add-content-page-object.ts'
import { ExtensionSidebarPageObject } from '../../../page-objects/extension-sidebar-page-object.ts'

// The extension suite runs against a self-hosted instance. There, a page saved
// from the extension is kept as the saver's private copy of the HTML the
// extension sent; the server never fetches the page again. A URL saved
// without HTML still goes through the server fetch and public-page detection.
//
// Real public pages, each used by no other scenario (the profile account is
// shared across the run). Titles are read from the live page, never written
// here.
const EXTENSION_SAVE_URL =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/201'
const TWO_ACCOUNTS_URL =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/301'
const URL_ONLY_SAVE_URL =
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/303'

interface SavedPage extends Record<string, unknown> {
    id: string
    owner: string | null
    title: string | null
    scope: string | null
    evidence: string[] | null
}

const SAVED_PAGE_SQL = `
    select ce.id,
           ce.user_id as owner,
           ce.metadata->>'title' as title,
           ce.metadata->>'public_web_scope' as scope,
           (select array_agg(e->>'type')
              from jsonb_array_elements(
                  coalesce(ce.metadata->'public_web_detection_evidence', '[]'::jsonb)
              ) e) as evidence
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' = $2`

interface SaveRequest extends Record<string, unknown> {
    winner: string | null
    origin_outcome: string | null
    fetch_status: string
    indexing_status: string
}

const SAVE_REQUEST_SQL = `
    select result_payload->'webRetrieval'->>'winner' as winner,
           result_payload->'webRetrieval'->>'originOutcome' as origin_outcome,
           fetch_status,
           indexing_status
    from content_processing_requests
    where user_id = $1 and content_entity_id = $2 and parent_request_id is null
    order by created_at desc
    limit 1`

const CHUNK_COUNT_SQL = `
    select count(*)::int as chunks
    from content_search_chunks
    where content_entity_id = $1`

test('a page saved from the extension is kept as a private copy of the browser HTML, without a server fetch', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    const savedPages = () =>
        extensionDb.query<SavedPage>(SAVED_PAGE_SQL, [
            signedInExtension.id,
            EXTENSION_SAVE_URL,
        ])
    expect(await savedPages()).toHaveLength(0)

    await extension.openWebsite(browser, EXTENSION_SAVE_URL)
    const liveTitle = await browser.title()
    await browser.keyboard.press('Alt+n')
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await sidebar.savePage.tap()

    // Visible in the extension: the page is saved.
    await expect(sidebar.deleteSavedPage).toBeVisible()

    // Persisted: one private copy, owned by this person, with the live title.
    await expect
        .poll(async () => (await savedPages()).length, { timeout: 60_000 })
        .toBe(1)
    const [page] = await savedPages()
    expect(page!.title).toBe(liveTitle)
    expect(page!.scope).toBe('user-scoped-web')
    expect(page!.evidence).toEqual(['self-hosted-browser-copy'])
    expect(page!.owner).toBe(signedInExtension.id)

    // The save used the browser copy and did not fetch the page again, and
    // the page's text was indexed.
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<SaveRequest>(SAVE_REQUEST_SQL, [
                        signedInExtension.id,
                        page!.id,
                    ])
                )[0]?.indexing_status,
            { timeout: 120_000 },
        )
        .toBe('completed')
    const [request] = await extensionDb.query<SaveRequest>(SAVE_REQUEST_SQL, [
        signedInExtension.id,
        page!.id,
    ])
    expect(request!.winner).toBe('browser_self_hosted')
    expect(request!.origin_outcome).toBe('skipped')
    expect(request!.fetch_status).toBe('completed')
    const [{ chunks }] = await extensionDb.query<{ chunks: number }>(
        CHUNK_COUNT_SQL,
        [page!.id],
    )
    expect(chunks).toBeGreaterThan(0)

    // Visible in the web app, also after a reload.
    await app.open('/dashboard')
    await expect(screen.getByText(liveTitle)).toBeVisible({ timeout: 20_000 })
    await browser.reload()
    await expect(screen.getByText(liveTitle)).toBeVisible({ timeout: 20_000 })
})

test('two accounts saving the same page from the extension each keep their own private copy', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    // Prerequisite: another account on the instance already saved this page
    // with its browser copy.
    const peer = await createExtensionTestAccount(extension.namespace)
    const peerPageId = await savePageWithBrowserCopyAsAccount(
        extension.namespace,
        peer,
        { url: TWO_ACCOUNTS_URL },
    )
    const [peerPage] = await extensionDb.query<SavedPage>(SAVED_PAGE_SQL, [
        peer.id,
        TWO_ACCOUNTS_URL,
    ])
    expect(peerPage!.id).toBe(peerPageId)
    expect(peerPage!.scope).toBe('user-scoped-web')
    expect(peerPage!.owner).toBe(peer.id)

    const savedPages = () =>
        extensionDb.query<SavedPage>(SAVED_PAGE_SQL, [
            signedInExtension.id,
            TWO_ACCOUNTS_URL,
        ])
    expect(await savedPages()).toHaveLength(0)

    await extension.openWebsite(browser, TWO_ACCOUNTS_URL)
    const liveTitle = await browser.title()
    await browser.keyboard.press('Alt+n')
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await sidebar.savePage.tap()
    await expect(sidebar.deleteSavedPage).toBeVisible()

    // Persisted: this person's own private copy, not the peer's.
    await expect
        .poll(async () => (await savedPages()).length, { timeout: 60_000 })
        .toBe(1)
    const [page] = await savedPages()
    expect(page!.id).not.toBe(peerPageId)
    expect(page!.scope).toBe('user-scoped-web')
    expect(page!.evidence).toEqual(['self-hosted-browser-copy'])
    expect(page!.owner).toBe(signedInExtension.id)

    // The peer's copy is unchanged and still theirs.
    const [peerPageAfter] = await extensionDb.query<SavedPage>(SAVED_PAGE_SQL, [
        peer.id,
        TWO_ACCOUNTS_URL,
    ])
    expect(peerPageAfter!.id).toBe(peerPageId)
    expect(peerPageAfter!.owner).toBe(peer.id)

    await app.open('/dashboard')
    await expect(screen.getByText(liveTitle)).toBeVisible({ timeout: 20_000 })
})

test('a URL added in the web app without browser HTML is still fetched by the server, not kept as a browser copy', async ({
    app,
    browser,
    screen,
    signedInExtension,
    extensionDb,
}) => {
    const savedPages = () =>
        extensionDb.query<SavedPage>(SAVED_PAGE_SQL, [
            signedInExtension.id,
            URL_ONLY_SAVE_URL,
        ])
    expect(await savedPages()).toHaveLength(0)

    const addContent = new AddContentPageObject(app, screen)
    await addContent.goto()
    await addContent.importUrls(URL_ONLY_SAVE_URL)
    await expect(addContent.urlsField).toBeHidden()

    await expect
        .poll(async () => (await savedPages()).length, { timeout: 90_000 })
        .toBe(1)
    const [page] = await savedPages()
    // Its scope comes from the usual public-page detection of the fetched
    // copy; what matters here is that no browser copy was kept.
    expect(page!.evidence ?? []).not.toContain('self-hosted-browser-copy')

    const [request] = await extensionDb.query<SaveRequest>(SAVE_REQUEST_SQL, [
        signedInExtension.id,
        page!.id,
    ])
    expect(['origin', 'provider']).toContain(request!.winner)
    expect(request!.origin_outcome).not.toBe('skipped')

    const title = page!.title!
    await expect(addContent.cardTitles(title)).toHaveCount(1)
    await browser.reload()
    await expect(addContent.cardTitles(title)).toHaveCount(1)
})
