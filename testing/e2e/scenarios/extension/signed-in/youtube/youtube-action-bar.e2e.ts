import { randomUUID } from 'node:crypto'
import { expect } from 'e2e'
import { test } from '../../../../extension/fixtures.ts'
import { ExtensionSidebarPageObject } from '../../../../page-objects/extension-sidebar-page-object.ts'
import { ExtensionYoutubePageObject } from '../../../../page-objects/extension-youtube-page-object.ts'

// Real public YouTube videos, short and non-political. Titles and
// transcript words are read from the live pages, never written here.
// "Me at the zoo" (19 s, the first YouTube video).
const ZOO_VIDEO = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const ZOO_VIDEO_ID = 'jNQXAC9IVRw'

// The account's library entries for a video, by its video id.
const SAVED_VIDEO_SQL = `
    select ce.id, ce.type, ce.metadata->>'title' as title
    from user_content_entities uce
    join content_entities ce on ce.id = uce.content_id
    where uce.user_id = $1 and ce.metadata->>'url' like $2
      and coalesce(ce.metadata->>'unsaved', 'false') <> 'true'`

// Notes by the account with this text, and the selectors they reference.
const NOTE_REFERENCES_SQL = `
    select note.id, selector.metadata->>'selector_type' as selector_type,
           target.metadata->>'url' as target_url
    from content_entities note
    left join content_entities_relationships ref
      on ref.source_id = note.id and ref.relationship_type = 'reference'
    left join content_entities selector on selector.id = ref.target_id
    left join content_entities target
      on target.id = (selector.metadata->>'target_id')::uuid
    where note.type = 'annotation'
      and note.user_id = $1
      and note.metadata->>'text' like $2`

const videoTitle = (pageTitle: string) => pageTitle.replace(/ - YouTube$/, '')

// Blocked, 2026-12-08: every YouTube save, transcript and video note goes
// through the social-content provider (SocialCrawl), and the local
// SocialCrawl account answers 402 INSUFFICIENT_CREDITS ("Your account has 0
// credits remaining"). Not a product result; remove once it has credits.
const SOCIALCRAWL_BLOCKED = 'SocialCrawl 402 no credits'

test('a person saves a YouTube video from the sidebar and it is in the library as a video', async ({
    app,
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    test.fail(true, SOCIALCRAWL_BLOCKED)
    const params = [signedInExtension.id, `%${ZOO_VIDEO_ID}%`]
    expect(await extensionDb.query(SAVED_VIDEO_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, ZOO_VIDEO)
    const youtube = new ExtensionYoutubePageObject(
        screen,
        browser,
        extension.inPage(browser),
    )
    await youtube.declineCookiesIfAsked()
    const liveTitle = videoTitle(await browser.title())
    await browser.keyboard.press('Alt+n')
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await sidebar.savePage.tap()

    // Visible: the sidebar now offers to delete the saved video.
    await expect(sidebar.deleteSavedPage).toBeVisible()
    // Persisted: one YouTube entry for this video with its live title.
    // A save error toast ends the wait early (blocked provider).
    await sidebar.waitForResultOrNotification(
        'the saved video',
        async () =>
            (await extensionDb.query(SAVED_VIDEO_SQL, params)).length > 0,
        60_000,
    )
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<{ type: string; title: string }>(
                        SAVED_VIDEO_SQL,
                        params,
                    )
                ).map((row) => [row.type, row.title]),
            { timeout: 60_000 },
        )
        .toEqual([['youtube', liveTitle]])
    // Visible in the web app: the dashboard lists it.
    await app.open('/dashboard')
    await expect(screen.getByText(liveTitle).first()).toBeVisible({
        timeout: 20_000,
    })
})

test('"Transcript" opens the video transcript in the sidebar and its search finds a spoken word', async ({
    browser,
    screen,
    extension,
    signedInExtension,
}) => {
    test.fail(true, SOCIALCRAWL_BLOCKED)
    void signedInExtension
    await extension.openWebsite(browser, ZOO_VIDEO)
    const youtube = new ExtensionYoutubePageObject(
        screen,
        browser,
        extension.inPage(browser),
    )
    await youtube.declineCookiesIfAsked()

    await youtube.transcript.tap()

    // Visible: the transcript lists the video's segments from its start.
    // A transcript that failed to load ends the wait early.
    await youtube.waitForTranscript(60_000)
    await expect(youtube.transcriptSegments.first()).toBeVisible({
        timeout: 60_000,
    })
    await expect(youtube.searchTranscript).toBeVisible()
    const segmentCount = await youtube.transcriptSegments.count()
    const lastSegmentText = (
        (await youtube.transcriptSegments.last().textContent()) ?? ''
    ).replace(/^\s*\d{1,2}:\d{2}\s*/, '')
    // A word actually spoken in the last segment, read from the transcript.
    const spokenWord = lastSegmentText
        .split(/[^A-Za-z']+/)
        .filter((word) => word.length >= 4)
        .pop()
    expect(spokenWord).toBeTruthy()

    await youtube.searchTranscript.fill(spokenWord!)

    // Searching keeps the segment that contains the word.
    await expect(
        youtube.transcriptSegments.filter({ hasText: spokenWord! }).first(),
    ).toBeVisible()
    expect(segmentCount).toBeGreaterThan(0)
})

test('"Add Note" on a YouTube video saves a note that points at the video moment', async ({
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    // What the person types; unique so the persisted check is this action's.
    test.fail(true, SOCIALCRAWL_BLOCKED)
    const noteText = `First YouTube upload ${randomUUID().slice(0, 8)}`
    const params = [signedInExtension.id, `%${noteText}%`]
    expect(await extensionDb.query(NOTE_REFERENCES_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, ZOO_VIDEO)
    const youtube = new ExtensionYoutubePageObject(
        screen,
        browser,
        extension.inPage(browser),
    )
    await youtube.declineCookiesIfAsked()

    await youtube.addNote.tap()

    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await expect(sidebar.noteEditor).toBeVisible()
    await sidebar.writeAndSaveNote(noteText)

    // Visible: the note is listed in the sidebar.
    await expect(sidebar.inPage.getByText(noteText).first()).toBeVisible()
    // Persisted: one note with that text that references a moment of this video.
    // A save error toast ends the wait early (blocked provider).
    await sidebar.waitForResultOrNotification(
        'the saved note',
        async () =>
            (await extensionDb.query(NOTE_REFERENCES_SQL, params)).length > 0,
        30_000,
    )
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<{
                        selector_type: string | null
                        target_url: string | null
                    }>(NOTE_REFERENCES_SQL, params)
                ).map((row) => [
                    row.selector_type,
                    row.target_url?.includes(ZOO_VIDEO_ID) ?? false,
                ]),
            { timeout: 30_000 },
        )
        .toEqual([['media_range', true]])
})

test('"Snapshot" puts the current video frame into a note that is saved with the video', async ({
    browser,
    screen,
    extension,
    signedInExtension,
    extensionDb,
}) => {
    test.fail(true, SOCIALCRAWL_BLOCKED)
    const noteText = `Elephants frame ${randomUUID().slice(0, 8)}`
    const params = [signedInExtension.id, `%${noteText}%`]
    expect(await extensionDb.query(NOTE_REFERENCES_SQL, params)).toHaveLength(0)

    await extension.openWebsite(browser, ZOO_VIDEO)
    const youtube = new ExtensionYoutubePageObject(
        screen,
        browser,
        extension.inPage(browser),
    )
    await youtube.declineCookiesIfAsked()

    await youtube.snapshot.tap()

    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser))
    await expect(sidebar.noteEditor).toBeVisible()
    await sidebar.writeAndSaveNote(noteText)

    await expect(sidebar.inPage.getByText(noteText).first()).toBeVisible()
    // Persisted: the note references a screenshot of this video.
    // A save error toast ends the wait early (blocked provider).
    await sidebar.waitForResultOrNotification(
        'the saved note',
        async () =>
            (await extensionDb.query(NOTE_REFERENCES_SQL, params)).length > 0,
        30_000,
    )
    await expect
        .poll(
            async () =>
                (
                    await extensionDb.query<{
                        selector_type: string | null
                        target_url: string | null
                    }>(NOTE_REFERENCES_SQL, params)
                ).map((row) => [
                    row.selector_type,
                    row.target_url?.includes(ZOO_VIDEO_ID) ?? false,
                ]),
            { timeout: 30_000 },
        )
        .toEqual([['video_screenshot', true]])
})
