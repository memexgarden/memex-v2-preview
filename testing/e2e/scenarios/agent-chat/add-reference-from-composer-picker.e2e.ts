import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'

// Real public pages; titles come from the saved live pages.
const TARDIGRADE = 'https://en.wikipedia.org/wiki/Tardigrade'
const PHOTOSYNTHESIS = 'https://en.wikipedia.org/wiki/Photosynthesis'

// The send half needs a finished answer, which local stacks cannot give yet
// (Provider MCP upstream must be HTTPS); these cases cover the composer.
describe('add a saved page to the Ask composer', () => {
    test('picks a saved page, and the composer shows it as a reference', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('library')
        const tardigrade = seeded.page(TARDIGRADE)
        await signIn(app, browser, seeded.account)
        const ask = new AskChatPageObject(app, screen, browser)
        await ask.goto()
        await expect(ask.referenceChips).toHaveCount(0)

        await ask.addReference(tardigrade!.title!)

        await expect(ask.referencePicker).toBeHidden()
        await expect(ask.referenceChip(tardigrade!.title!)).toBeVisible()
        await expect(ask.referenceChips).toHaveCount(1)
    })

    test('adds two pages as two references', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('library')
        const tardigrade = seeded.page(TARDIGRADE)
        const photosynthesis = seeded.page(PHOTOSYNTHESIS)
        await signIn(app, browser, seeded.account)
        const ask = new AskChatPageObject(app, screen, browser)
        await ask.goto()

        await ask.addReference(tardigrade!.title!)
        await ask.addReference(photosynthesis!.title!)

        await expect(ask.referenceChip(tardigrade!.title!)).toBeVisible()
        await expect(ask.referenceChip(photosynthesis!.title!)).toBeVisible()
        await expect(ask.referenceChips).toHaveCount(2)
    })
})
