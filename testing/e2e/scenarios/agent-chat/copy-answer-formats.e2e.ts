import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    providerApiKey,
    readChatMessages,
    signIn,
    test,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'

// Live provider (OpenRouter, Memex's default chat model). The answer's
// wording is never asserted: expectations come from the stored answer.
const QUESTION =
    'Without searching my library, list the three primary colors of light as a Markdown bullet list, with each color name in bold. Reply with only the list.'

describe('copy an AI chat answer', () => {
    test(
        'copies the answer as Markdown, as HTML source and as rich text',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts }) => {
            const account = await accounts.create()
            await signIn(app, browser, account)
            const settings = new SettingsAiPageObject(app, screen)
            const ask = new AskChatPageObject(app, screen, browser)
            // Prerequisite, not under test here: the user's AI account.
            await settings.goto()
            await expect(settings.noLinkedAccountsMessage).toBeVisible()
            await settings.connectApiKey(
                'OpenRouter',
                providerApiKey('openrouter'),
            )
            await expect(settings.addProviderDialog).toBeHidden()
            await ask.goto()
            await expect(ask.messageField).toBeVisible()

            // Prerequisite: one finished answer written in Markdown.
            await ask.ask(QUESTION)
            await ask.waitForFinishedAnswers(1)
            const threadId = await ask.openChatSessionId()
            expect(threadId).toBeTruthy()
            await expect
                .poll(
                    async () =>
                        (await readChatMessages(account, threadId!)).filter(
                            (message) => message.role === 'assistant',
                        ).length,
                    { timeout: 30_000 },
                )
                .toBe(1)
            const storedAnswer = (await readChatMessages(account, threadId!))
                .find((message) => message.role === 'assistant')!
                .text.trim()
            const boldTexts = Array.from(
                storedAnswer.matchAll(/\*\*([^*\n]+)\*\*/g),
                (match) => match[1]!,
            )
            // The model followed the format, so there is rich text to copy.
            expect(boldTexts.length).toBeGreaterThan(0)
            expect(storedAnswer).toMatch(/^\s*[-*+] /m)
            const answer = ask.messageArticles.nth(1)

            // Markdown: the answer's Markdown source as plain text.
            await ask.copyMessageAs(answer, 'Markdown')
            await expect(ask.messageCopiedButton(answer)).toBeVisible()
            const markdown = await ask.readClipboard()
            expect(markdown.plainText?.trim()).toBe(storedAnswer)
            expect(markdown.html).toBeNull()

            // HTML: the rendered answer's HTML source as plain text.
            await ask.copyMessageAs(answer, 'HTML')
            await expect(ask.messageCopiedButton(answer)).toBeVisible()
            const html = await ask.readClipboard()
            expect(html.html).toBeNull()
            expect(html.plainText).toMatch(/<ul>[\s\S]*<li>[\s\S]*<\/ul>/)
            expect(html.plainText).not.toContain('**')
            for (const boldText of boldTexts) {
                expect(html.plainText).toContain(`<strong>${boldText}</strong>`)
            }

            // Rich text: formatted HTML for editors, and the readable text
            // without Markdown syntax for apps that paste plain text only.
            await ask.copyMessageAs(answer, 'Rich Text')
            await expect(ask.messageCopiedButton(answer)).toBeVisible()
            const richText = await ask.readClipboard()
            expect(richText.html).toMatch(/<ul>[\s\S]*<li>[\s\S]*<\/ul>/)
            expect(richText.html).not.toContain('**')
            for (const boldText of boldTexts) {
                expect(richText.html).toContain(`<strong>${boldText}</strong>`)
            }
            expect(richText.plainText).not.toContain('**')
            expect(richText.plainText).not.toContain('](')
            expect(richText.plainText).not.toMatch(/^\s*[-*+] /m)
            for (const boldText of boldTexts) {
                expect(richText.plainText).toMatch(
                    new RegExp(`^• ${boldText}`, 'm'),
                )
            }
        },
    )
})
