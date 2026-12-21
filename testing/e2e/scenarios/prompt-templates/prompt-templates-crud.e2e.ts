import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    readChatThreads,
    signIn,
    test,
    type BackendProbe,
    type TestAccount,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { PromptTemplatesPageObject } from '../../page-objects/prompt-templates-page-object.ts'

// User-typed template text (user input, not content expectations).
const TITLE = 'Tardigrade facts'
const PROMPT = 'List three facts about tardigrades.'
const RENAMED = 'Three tardigrade facts'
// Memex's built-in templates every new account starts with.
const BUILT_IN = ['Summarize page', 'Brainstorm follow-ups', 'Extract facts']

interface TemplateRow {
    id: string
    updated_at: string
    deleted_at: string | null
    data: { title: string; promptText: string }
}

function templates(
    backend: BackendProbe,
    account: TestAccount,
): Promise<TemplateRow[]> {
    return backend.rows<TemplateRow>(account, 'user_prompt_templates', {
        select: 'id,updated_at,deleted_at,data',
    })
}

describe('prompt templates', () => {
    test('creates a template that is saved and listed after a reload', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)
        const promptTemplates = new PromptTemplatesPageObject(screen)
        await ask.goto()
        for (const title of BUILT_IN) {
            await expect(promptTemplates.template(title)).toBeVisible()
        }

        await promptTemplates.create(TITLE, PROMPT)

        await expect(promptTemplates.editor).toBeHidden()
        await expect(promptTemplates.template(TITLE)).toBeVisible()
        const created = (await templates(backend, account)).filter(
            (row) => row.data.title === TITLE,
        )
        expect(created).toHaveLength(1)
        expect(created[0]).toMatchObject({
            deleted_at: null,
            data: { title: TITLE, promptText: PROMPT },
        })
        await browser.reload()
        await expect(promptTemplates.template(TITLE)).toBeVisible()
        for (const title of BUILT_IN) {
            await expect(promptTemplates.template(title)).toBeVisible()
        }
    })

    test('renames a template, and keeps the change after a reload', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)
        const promptTemplates = new PromptTemplatesPageObject(screen)
        await ask.goto()
        await promptTemplates.create(TITLE, PROMPT)
        await expect(promptTemplates.template(TITLE)).toBeVisible()
        const [before] = (await templates(backend, account)).filter(
            (row) => row.data.title === TITLE,
        )
        expect(before).toBeTruthy()

        await promptTemplates.openEditor(TITLE)
        await expect(promptTemplates.titleField).toHaveValue(TITLE)
        await expect(promptTemplates.promptField).toContainText(PROMPT)
        await promptTemplates.titleField.fill(RENAMED)
        await promptTemplates.saveButton.click()

        await expect(promptTemplates.editor).toBeHidden()
        await expect(promptTemplates.template(RENAMED)).toBeVisible()
        await expect(promptTemplates.template(TITLE)).toBeHidden()
        // The same template changed; no second one was made.
        const after = (await templates(backend, account)).filter(
            (row) => row.id === before!.id,
        )
        expect(after[0]?.data).toMatchObject({
            title: RENAMED,
            promptText: PROMPT,
        })
        expect(after[0]!.updated_at).not.toBe(before!.updated_at)
        expect(
            (await templates(backend, account)).filter((row) =>
                [TITLE, RENAMED].includes(row.data.title),
            ),
        ).toHaveLength(1)
        await browser.reload()
        await expect(promptTemplates.template(RENAMED)).toBeVisible()
        await expect(promptTemplates.template(TITLE)).toBeHidden()
    })

    test('cancelling a new template saves nothing', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)
        const promptTemplates = new PromptTemplatesPageObject(screen)
        await ask.goto()
        await promptTemplates.addButton.click()
        await promptTemplates.fillEditor(TITLE, PROMPT)

        await promptTemplates.cancelButton.click()

        await expect(promptTemplates.editor).toBeHidden()
        await expect(promptTemplates.template(TITLE)).toBeHidden()
        expect(
            (await templates(backend, account)).filter(
                (row) => row.data.title === TITLE,
            ),
        ).toEqual([])
        await browser.reload()
        await expect(promptTemplates.template(BUILT_IN[0]!)).toBeVisible()
        await expect(promptTemplates.template(TITLE)).toBeHidden()
    })

    test('applying a template puts its prompt in the composer without sending', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const ask = new AskChatPageObject(app, screen, browser)
        const promptTemplates = new PromptTemplatesPageObject(screen)
        await ask.goto()
        await promptTemplates.create(TITLE, PROMPT)
        await expect(promptTemplates.template(TITLE)).toBeVisible()

        await promptTemplates.apply(TITLE)

        await expect(ask.messageField).toContainText(PROMPT)
        await expect(ask.messageArticles).toHaveCount(0)
        expect(await readChatThreads(account)).toEqual([])
    })
})
