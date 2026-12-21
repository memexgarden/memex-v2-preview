import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    providerApiKey,
    readUserSettings,
    signIn,
    test,
    type TestAccount,
} from '../../fixtures.ts'
import { AskChatPageObject } from '../../page-objects/ask-chat-page-object.ts'
import { SettingsAiPageObject } from '../../page-objects/settings-ai-page-object.ts'

// Memex's default chat model, as the live OpenRouter catalog names it.
const DEFAULT_MODEL = 'DeepSeek V4 Flash 0423'

// The picker's reasoning levels, as the app labels them.
const ALL_REASONING_LEVELS = [
    'Auto',
    'Off',
    'Low',
    'Medium',
    'High',
    'Extra High',
    'Max',
]

async function connectOpenRouter(
    settings: SettingsAiPageObject,
): Promise<void> {
    await settings.goto()
    await settings.connectApiKey('OpenRouter', providerApiKey('openrouter'))
    await expect(settings.addProviderDialog).toBeHidden()
}

async function storedAiChat(account: TestAccount) {
    const aiChat = (await readUserSettings(account)).aiChat ?? {}
    return {
        modelId: aiChat.selectedModelId as string | null | undefined,
        thinkingLevel: aiChat.selectedThinkingLevel as
            | string
            | null
            | undefined,
        favoriteModelIds: (aiChat.favoriteModelIds ?? []) as string[],
        selectedSpeed: aiChat.selectedSpeed as string | null | undefined,
    }
}

/**
 * Row names that pick exactly one row: no other row has the same name or
 * starts with it (the row locator matches a name prefix), and not the
 * default model, which starts selected.
 */
function distinctModelNames(rows: Array<{ name: string }>): string[] {
    const names = rows.map((row) => row.name)
    return names.filter(
        (name) =>
            name !== DEFAULT_MODEL &&
            names.filter(
                (other) => other === name || other.startsWith(`${name} `),
            ).length === 1,
    )
}

/** Signs in a fresh account with OpenRouter connected, on Ask's picker. */
async function openOpenRouterModels(
    fixtures: {
        app: Parameters<typeof signIn>[0]
        browser: Parameters<typeof signIn>[1]
        screen: ConstructorParameters<typeof AskChatPageObject>[1]
        accounts: { create(): Promise<TestAccount> }
    },
    options: { tab?: boolean } = {},
): Promise<{ account: TestAccount; ask: AskChatPageObject }> {
    const { app, browser, screen, accounts } = fixtures
    const account = await accounts.create()
    await signIn(app, browser, account)
    const settings = new SettingsAiPageObject(app, screen)
    const ask = new AskChatPageObject(app, screen, browser)
    await connectOpenRouter(settings)
    await ask.goto()
    await ask.openModelPicker()
    if (options.tab !== false) {
        await ask.openProviderTab('OpenRouter')
        await expect(ask.modelRows.first()).toBeVisible({ timeout: 30_000 })
    }
    return { account, ask }
}

function isNonDecreasing<T>(
    values: T[],
    compare: (a: T, b: T) => number,
): boolean {
    return values.every(
        (value, index) =>
            index === 0 || compare(values[index - 1]!, value) <= 0,
    )
}

describe('choose the chat model in the model picker', () => {
    test('picks an OpenRouter model, and Ask keeps it after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, ask } = await openOpenRouterModels({
            app,
            browser,
            screen,
            accounts,
        })
        const [model] = distinctModelNames(await ask.visibleModelRows())
        expect(model).toBeTruthy()
        const before = await storedAiChat(account)

        await ask.pickModel(model!)

        await expect(ask.modelPicker).toBeHidden()
        await expect(ask.modelPickerTrigger(model!)).toBeVisible()
        await expect
            .poll(async () => (await storedAiChat(account)).modelId)
            .not.toBe(before.modelId)
        expect((await storedAiChat(account)).modelId).toBeTruthy()
        await browser.reload()
        await expect(ask.modelPickerTrigger(model!)).toBeVisible()
    })

    test('shows the OpenRouter API price on each OpenRouter model', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { ask } = await openOpenRouterModels({
            app,
            browser,
            screen,
            accounts,
        })

        const rows = await ask.visibleModelRows()

        expect(rows.length).toBeGreaterThan(0)
        expect(
            rows.filter(
                (row) => row.inputPrice == null || row.outputPrice == null,
            ),
        ).toEqual([])
    })

    test('narrows the list by search, and says when nothing matches', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { ask } = await openOpenRouterModels({
            app,
            browser,
            screen,
            accounts,
        })
        const allRows = await ask.visibleModelRows()
        // Search also matches the provider prefix the rows hide ("DeepSeek:
        // R1"), so the query is one real row's whole name.
        const names = distinctModelNames(allRows)
        const query = names[names.length - 1]!
        const other = names.find(
            (name) =>
                !name.toLowerCase().includes(query.toLowerCase()) &&
                !query.toLowerCase().includes(name.toLowerCase()),
        )!

        await ask.modelSearchField.fill(query)

        await expect(ask.modelOption(query)).toBeVisible()
        await expect(ask.modelOption(other)).toBeHidden()
        expect((await ask.visibleModelRows()).length).toBeLessThan(
            allRows.length,
        )

        await ask.modelSearchField.fill(`${query} zzqx`)

        await expect(ask.modelRows).toHaveCount(0)
        await expect(ask.modelListEmptyMessage('No models found')).toBeVisible()
    })

    test('sorts OpenRouter models by name', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { ask } = await openOpenRouterModels({
            app,
            browser,
            screen,
            accounts,
        })

        await ask.sortModelsBy('Name (A-Z)')

        const names = (await ask.visibleModelRows()).map((row) => row.name)
        expect(names.length).toBeGreaterThan(1)
        expect(isNonDecreasing(names, (a, b) => a.localeCompare(b))).toBe(true)
    })

    test('sorts OpenRouter models by input price, then by output price', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { ask } = await openOpenRouterModels({
            app,
            browser,
            screen,
            accounts,
        })

        await ask.sortModelsBy('Input price (low-high)')

        const byInput = await ask.visibleModelRows()
        expect(byInput.every((row) => row.inputPrice != null)).toBe(true)
        expect(
            isNonDecreasing(
                byInput.map((row) => row.inputPrice!),
                (a, b) => a - b,
            ),
        ).toBe(true)

        await ask.sortModelsBy('Output price (low-high)')

        const byOutput = await ask.visibleModelRows()
        expect(byOutput.every((row) => row.outputPrice != null)).toBe(true)
        expect(
            isNonDecreasing(
                byOutput.map((row) => row.outputPrice!),
                (a, b) => a - b,
            ),
        ).toBe(true)
    })
})

describe('favourite chat models', () => {
    test('stars models into Favourites, keeps them after a reload, and unstars one', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, ask } = await openOpenRouterModels({
            app,
            browser,
            screen,
            accounts,
        })
        const [first, second] = distinctModelNames(await ask.visibleModelRows())
        expect(await storedAiChat(account)).toMatchObject({
            favoriteModelIds: [],
        })

        await ask.toggleFavourite(first!)
        await ask.toggleFavourite(second!)

        await ask.openFavouritesTab()
        await expect
            .poll(async () =>
                (await ask.visibleModelRows()).map((row) => row.name),
            )
            .toEqual([first, second])
        await expect
            .poll(async () => (await storedAiChat(account)).favoriteModelIds)
            .toHaveLength(2)
        await browser.reload()
        await ask.openModelPicker()
        // With favourites the picker opens on them.
        await expect(ask.favouritesTab).toHaveAttribute('aria-selected', 'true')
        await expect
            .poll(async () =>
                (await ask.visibleModelRows()).map((row) => row.name),
            )
            .toEqual([first, second])
        const stored = (await storedAiChat(account)).favoriteModelIds

        await ask.toggleFavourite(first!)

        await expect
            .poll(async () =>
                (await ask.visibleModelRows()).map((row) => row.name),
            )
            .toEqual([second])
        await expect
            .poll(async () => (await storedAiChat(account)).favoriteModelIds)
            .toEqual([stored[1]])
    })

    test('Alt+1 in the picker and Alt+2 in the message field pick those favourites', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, ask } = await openOpenRouterModels({
            app,
            browser,
            screen,
            accounts,
        })
        const [first, second] = distinctModelNames(await ask.visibleModelRows())
        await ask.toggleFavourite(first!)
        await ask.toggleFavourite(second!)
        await expect
            .poll(async () => (await storedAiChat(account)).favoriteModelIds)
            .toHaveLength(2)
        const [firstId, secondId] = (await storedAiChat(account))
            .favoriteModelIds

        await ask.pressFavouriteHotkeyInPicker(1)

        await expect(ask.modelPicker).toBeHidden()
        await expect(ask.modelPickerTrigger(first!)).toBeVisible()
        await expect
            .poll(async () => (await storedAiChat(account)).modelId)
            .toBe(firstId)

        await ask.pressFavouriteHotkeyInMessageField(2)

        await expect(ask.modelPickerTrigger(second!)).toBeVisible()
        await expect
            .poll(async () => (await storedAiChat(account)).modelId)
            .toBe(secondId)
        await browser.reload()
        await expect(ask.modelPickerTrigger(second!)).toBeVisible()
    })
})

describe('choose the reasoning level', () => {
    test('sets High, and keeps it after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, ask } = await openOpenRouterModels(
            { app, browser, screen, accounts },
            {
                tab: false,
            },
        )
        await expect(ask.reasoningLevelButton('Auto')).toHaveAttribute(
            'aria-pressed',
            'true',
        )

        await ask.chooseReasoningLevelInPicker('High')

        await expect(ask.reasoningLevelButton('High')).toHaveAttribute(
            'aria-pressed',
            'true',
        )
        await expect
            .poll(async () => (await storedAiChat(account)).thinkingLevel)
            .toBe('high')
        await browser.reload()
        await ask.openModelPicker()
        await expect(ask.reasoningLevelButton('High')).toHaveAttribute(
            'aria-pressed',
            'true',
        )
    })

    test('offers Extra High and Max, and keeps Max after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, ask } = await openOpenRouterModels(
            { app, browser, screen, accounts },
            {
                tab: false,
            },
        )

        expect(await ask.reasoningLevelOptions()).toEqual(ALL_REASONING_LEVELS)

        await ask.chooseReasoningLevelInPicker('Extra High')

        await expect
            .poll(async () => (await storedAiChat(account)).thinkingLevel)
            .toBe('xhigh')

        await ask.chooseReasoningLevelInPicker('Max')

        await expect(ask.reasoningLevelButton('Max')).toHaveAttribute(
            'aria-pressed',
            'true',
        )
        await expect
            .poll(async () => (await storedAiChat(account)).thinkingLevel)
            .toBe('max')
        await browser.reload()
        await ask.openModelPicker()
        await expect(ask.reasoningLevelButton('Max')).toHaveAttribute(
            'aria-pressed',
            'true',
        )
    })
})

describe('choose Standard or Fast', () => {
    test('offers only Standard for an OpenRouter model, and stores no Fast', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, ask } = await openOpenRouterModels(
            { app, browser, screen, accounts },
            {
                tab: false,
            },
        )

        await expect(ask.standardSpeedButton).toHaveAttribute(
            'aria-pressed',
            'true',
        )
        await expect(ask.fastModeUnavailableButton).toBeDisabled()
        await expect(ask.fastSpeedButton).toBeHidden()
        expect((await storedAiChat(account)).selectedSpeed).not.toBe('fast')
    })
})

// The read of the OpenRouter catalog the OpenRouter tab lists.
const OPENROUTER_CATALOG_READ = '**/rpc/list_available_openrouter_models'

describe('refresh the model lists', () => {
    test('Refresh on the OpenRouter tab reloads its catalog, then shows the list again', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { ask } = await openOpenRouterModels({
            app,
            browser,
            screen,
            accounts,
        })
        const before = (await ask.visibleModelRows()).map((row) => row.name)
        // Holds the reload until the pending state was seen, then lets the
        // real request through unchanged.
        let releaseRead: () => void = () => {}
        const readReleased = new Promise<void>((resolve) => {
            releaseRead = resolve
        })
        let heldReads = 0
        await browser.route(OPENROUTER_CATALOG_READ, async (route) => {
            heldReads++
            await readReleased
            await route.continue()
        })
        const readFinished = browser.waitForResponse(OPENROUTER_CATALOG_READ)

        await ask.refreshModelsButton.click()

        await expect(ask.refreshingModelsButton).toBeDisabled()
        await expect.poll(() => heldReads).toBe(1)
        releaseRead()
        expect((await readFinished).status).toBe(200)
        await expect(ask.refreshModelsButton).toBeEnabled()
        await expect
            .poll(async () =>
                (await ask.visibleModelRows()).map((row) => row.name),
            )
            .toEqual(before)
        await browser.unroute(OPENROUTER_CATALOG_READ)
    })
})
