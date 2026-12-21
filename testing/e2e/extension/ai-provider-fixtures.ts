import type { WebApp } from '@e2e-dev/web'
import { expect, type Screen } from 'e2e'
import { SettingsAiPageObject } from '../page-objects/settings-ai-page-object.ts'
import {
    extensionProviderApiKey,
    type ExtensionDatabase,
    type ExtensionTestUser,
} from './fixtures.ts'
import type { ExtensionNamespace } from './namespace.ts'

/**
 * Prerequisite: the signed-in account has a connected OpenRouter account,
 * entered through the web app's Settings like a person does (the connection
 * itself is covered by scenarios/ai-runtime/connect-provider-with-api-key.e2e.ts).
 * Without one, the in-page chat shows "Connect your AI to ask questions"
 * instead of its composer. Does nothing when the account is connected.
 * Connecting sends no AI request.
 */
export async function connectOpenRouterInSettings(
    app: WebApp,
    screen: Screen,
    namespace: ExtensionNamespace,
    db: ExtensionDatabase,
    user: ExtensionTestUser,
): Promise<void> {
    const statuses = async () =>
        (
            await db.query<{ status: string }>(
                'select status from ai_runtime_connections where user_id = $1',
                [user.id],
            )
        ).map((row) => row.status)
    if ((await statuses()).includes('connected')) return
    const settings = new SettingsAiPageObject(app, screen)
    await settings.goto()
    await settings.connectApiKey(
        'OpenRouter',
        extensionProviderApiKey(namespace, 'openrouter'),
    )
    await expect(settings.addProviderDialog).toBeHidden()
    await expect.poll(statuses).toContain('connected')
}
