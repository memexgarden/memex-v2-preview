import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, tagContent, test } from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'
import { BottomSheetPageObject } from '../../page-objects/bottom-sheet-page-object.ts'
import { PhoneDashboardPageObject } from '../../page-objects/phone-dashboard-page-object.ts'

// A stable, non-political public article. Its title is read from what Memex
// fetched from the live page.
const MITOCHONDRION = 'https://en.wikipedia.org/wiki/Mitochondrion'
const TAG_PICKER_SHEET = 'Assign tags to imported content'

describe('add a URL with a tag on a phone', () => {
    test('tags the saved page with the tag picked in the sheet, also after a reload', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        // The tag exists before; tagging the new page is the action under test.
        const tag = await tagContent(account, 'Biology', [])
        await signIn(app, browser, account)
        const dashboard = new PhoneDashboardPageObject(app, browser, screen)
        const addContent = new AddContentPageObject(app, screen)
        const sheets = new BottomSheetPageObject(screen)
        await dashboard.goto()
        await addContent.openAddUrls()
        await addContent.urlsField.fill(MITOCHONDRION)

        await addContent.selectTagsButton.click()
        await addContent.chooseTagInPicker(tag.name)
        await sheets.dismissWithEscape(TAG_PICKER_SHEET)
        await expect(addContent.tagPicker).toBeHidden()
        await addContent.importButton.click()

        await expect
            .poll(
                async () =>
                    (
                        await backend.rows<{ tag_id: string }>(
                            account,
                            'user_content_entity_tags',
                        )
                    ).map((row) => row.tag_id),
                { timeout: 90_000 },
            )
            .toEqual([tag.id])
        const [tagged] = await backend.rows<{ content_entity_id: string }>(
            account,
            'user_content_entity_tags',
        )
        const [entity] = await backend.rows<{
            metadata: { title?: string; normalized_url?: string }
        }>(account, 'content_entities', {
            id: `eq.${tagged!.content_entity_id}`,
        })
        expect(entity!.metadata.normalized_url).toBe(
            'en.wikipedia.org/wiki/Mitochondrion',
        )
        const title = entity!.metadata.title!
        await expect(addContent.cardTag(title, tag.name)).toBeVisible()
        await browser.reload()
        await expect(addContent.cardTag(title, tag.name)).toBeVisible()
    })

    test('a swipe closes only the tag picker and keeps the link and the picked tag', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const tag = await tagContent(account, 'Biology', [])
        await signIn(app, browser, account)
        const dashboard = new PhoneDashboardPageObject(app, browser, screen)
        const addContent = new AddContentPageObject(app, screen)
        const sheets = new BottomSheetPageObject(screen)
        await dashboard.goto()
        await addContent.openAddUrls()
        await addContent.urlsField.fill(MITOCHONDRION)
        await addContent.selectTagsButton.click()
        await addContent.chooseTagInPicker(tag.name)

        await sheets.dragBarAway(TAG_PICKER_SHEET)

        await expect(addContent.addUrlsDialog).toBeVisible()
        await expect(addContent.tagPicker).toBeHidden()
        await expect(addContent.urlsField).toHaveValue(MITOCHONDRION)
        await expect(addContent.chosenTag(tag.name)).toBeVisible()
    })
})
