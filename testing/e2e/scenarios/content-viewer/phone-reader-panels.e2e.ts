import { expect } from 'e2e'
import {
    providerApiKey,
    readChatThreads,
    savePage,
    serviceRows,
    signIn,
    test,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { PHONE_VIEWPORT } from '../../page-objects/phone-dashboard-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'
import { ViewerPageObject } from '../../page-objects/viewer-page-object.ts'

test(
    'Phone reader footer panels share one bottom sheet and dismiss chat across repeated switches',
    { timeout: 180_000 },
    async ({ app, browser, screen, accounts }) => {
        const account = await accounts.create()
        const saved = await savePage(
            account,
            'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/204',
        )
        await signIn(app, browser, account)
        const settings = new SettingsAiPageObject(app, screen)
        await settings.goto()
        await expect(settings.noLinkedAccountsMessage).toBeVisible()
        await settings.connectApiKey('OpenRouter', providerApiKey('openrouter'))
        await expect(settings.addProviderDialog).toBeHidden()
        await expect
            .poll(async () =>
                (
                    await serviceRows<{ status: string }>(
                        'ai_runtime_connections',
                        { user_id: `eq.${account.id}`, select: 'status' },
                    )
                ).map((row) => row.status),
            )
            .toContain('connected')

        const viewer = new ViewerPageObject(app, screen, browser)
        const chat = new AskChatPageObject(app, screen, browser)
        await viewer.openOnPhone(saved.id)
        await expect(viewer.documentText('204 No Content')).toBeVisible({
            timeout: 30_000,
        })
        const before = await readChatThreads(account)
        const fields = {
            Ask: 'Chat message',
            Notes: 'Note editor',
            Search: 'Search',
        } as const
        for (const panel of [
            'Ask',
            'Notes',
            'Search',
            'Ask',
            'Search',
            'Notes',
        ] as const) {
            const button = viewer.phoneFooterButton(panel)
            await expect(button).toBeVisible()
            const trigger = await button.boundingBox()
            if (!trigger) throw new Error(`Missing ${panel} footer button`)
            expect(trigger.y + trigger.height / 2).toBeGreaterThan(
                PHONE_VIEWPORT.height * 0.8,
            )
            // Open the real composer without submitting a summary request.
            if (panel === 'Ask') await viewer.shiftTapPhoneFooterAi()
            else await button.click()

            await expect(viewer.phoneRouteSheet).toBeVisible()
            const field = viewer.phonePanelField(fields[panel])
            await expect(field).toBeVisible({ timeout: 20_000 })
            await expect
                .poll(async () => {
                    const sheet = await viewer.phoneRouteSheet.boundingBox()
                    return sheet && Math.round(sheet.y + sheet.height)
                })
                .toBe(PHONE_VIEWPORT.height)
            const sheet = await viewer.phoneRouteSheet.boundingBox()
            const input = await field.boundingBox()
            if (!sheet || !input)
                throw new Error(`Missing ${panel} panel geometry`)
            expect(sheet.y).toBeGreaterThan(0)
            expect(input.y).toBeGreaterThanOrEqual(sheet.y)
            expect(input.y + input.height).toBeLessThanOrEqual(
                sheet.y + sheet.height,
            )
            expect(input.x).toBeGreaterThanOrEqual(sheet.x)
            expect(input.x + input.width).toBeLessThanOrEqual(
                sheet.x + sheet.width,
            )
            if (panel !== 'Ask') await expect(chat.messageField).toBeHidden()
            await expect.poll(() => viewer.phonePanelSurfaces()).toEqual([])
            await viewer.closePhoneRouteSheet()
            await expect(chat.messageField).toBeHidden()
        }
        expect(await readChatThreads(account)).toEqual(before)
    },
)
