import type { Browser, WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/**
 * The dashboard's Ask (AI chat) surface: composer, message timeline, chat
 * history, prompt templates and the "connect your AI" overlay.
 */
export class AskChatPageObject {
    readonly #app: WebApp
    readonly #screen: Screen
    readonly #browser: Browser

    constructor(app: WebApp, screen: Screen, browser: Browser) {
        this.#app = app
        this.#screen = screen
        this.#browser = browser
    }

    /** Opens Ask the way a user does: the search box's mode menu → "Ask AI". */
    async gotoFromSearch(): Promise<void> {
        await this.#app.open('/dashboard')
        await this.chooseSearchMode('Ask AI')
    }

    get searchModeMenu(): Locator {
        return this.#screen.getByRole('combobox', {
            name: 'Search mode',
            exact: true,
        })
    }

    /** Picks an option of the search box's mode menu ("Ask AI", …). */
    async chooseSearchMode(option: string): Promise<void> {
        await this.searchModeMenu.click()
        await this.#screen
            .getByRole('option', { name: option, exact: true })
            .click()
    }

    /** The Ask route itself, as a bookmark or a reload opens it. */
    async goto(): Promise<void> {
        await this.#app.open('/dashboard/ask')
    }

    /** Opens an existing chat by id, as a bookmark or reload opens it. */
    async gotoThread(threadId: string): Promise<void> {
        await this.#app.open(
            `/dashboard/ask?agentSessionId=${encodeURIComponent(threadId)}`,
        )
    }

    /**
     * The "Save content on the go" card that a new account's dashboard
     * shows after a few seconds; it covers the composer's Send button.
     */
    get saveAnywherePrompt(): Locator {
        return this.#screen.getByLabel('Save content on the go', {
            exact: true,
        })
    }

    /** Waits for the card and closes it, as a user does before sending. */
    async dismissSaveAnywherePrompt(): Promise<void> {
        await this.saveAnywherePrompt
            .getByRole('button', { name: 'Close', exact: true })
            .click({ timeout: 15_000 })
    }

    /** The session id of the open chat, from the address bar (or null). */
    async openChatSessionId(): Promise<string | null> {
        const url = new URL(await this.#browser.url())
        return url.searchParams.get('agentSessionId')
    }

    get messageField(): Locator {
        // The composer's editor; a sent message keeps a read-only copy above.
        return this.#screen
            .getByRole('textbox', { name: 'Chat message', exact: true })
            .last()
    }

    get sendButton(): Locator {
        return this.#screen.getByRole('button', { name: 'Send', exact: true })
    }

    get stopButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Stop generating',
            exact: true,
        })
    }

    get historyButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'History',
            exact: true,
        })
    }

    get newChatButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'New Chat',
            exact: true,
        })
    }

    /**
     * The composer's model button showing Memex's default chat model
     * (DeepSeek V4 Flash), as it does once an account offers that model.
     */
    get modelSelectorButton(): Locator {
        return this.#screen.getByRole('button', { name: /DeepSeek V4 Flash/ })
    }

    /** The model button while no linked account offers models. */
    get modelsUnavailableButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Models unavailable',
            exact: true,
        })
    }

    /** One message bubble of the open chat (user or assistant). */
    get messageArticles(): Locator {
        return this.#screen.getByRole('article')
    }

    /** The user bubble that shows this text. */
    sentMessage(text: string): Locator {
        return this.messageArticles.filter({ hasText: text })
    }

    get editMessageButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Edit message',
            exact: true,
        })
    }

    /** The interrupted-run or send error shown in the timeline. */
    get errorAlert(): Locator {
        return this.#screen.getByRole('alert')
    }

    get dismissErrorButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Dismiss error',
            exact: true,
        })
    }

    /** The overlay that asks a user without an AI account to connect one. */
    get connectAiDialog(): Locator {
        return this.#screen
            .getByRole('dialog')
            .filter({ hasText: 'Connect your AI to ask questions' })
    }

    /**
     * The dialog that "Ask AI" in the search mode menu opens for a user
     * without a linked AI account: connect Memex to an outside agent.
     */
    get askSetupDialog(): Locator {
        return this.#screen.getByRole('dialog', {
            name: 'Set up an MCP connector to use Ask',
            exact: true,
        })
    }

    get connectAiDialogCloseButton(): Locator {
        return this.connectAiDialog.getByRole('button', {
            name: 'Close',
            exact: true,
        })
    }

    async typeMessage(text: string): Promise<void> {
        await this.messageField.click()
        await this.messageField.pressSequentially(text)
    }

    async ask(text: string): Promise<void> {
        await this.typeMessage(text)
        await this.sendButton.click()
    }

    // Follow-ups while a reply streams (queue, steer, edit)

    /**
     * The composer's send button while a reply streams and the composer
     * holds a draft, when the reply can take it mid-reply.
     */
    get steerButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Steer message',
            exact: true,
        })
    }

    /** The send button while a reply streams that cannot be steered. */
    get queueButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Queue message',
            exact: true,
        })
    }

    /** The send button while the composer edits a queued message. */
    get updateQueuedMessageButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Update queued message',
            exact: true,
        })
    }

    /** Types a follow-up and queues it with the alternate send (Mod+Enter). */
    async queueFollowUp(text: string): Promise<void> {
        await this.typeMessage(text)
        await this.messageField.press('ControlOrMeta+Enter')
    }

    /** Replaces the composer's whole text. */
    async replaceMessage(text: string): Promise<void> {
        await this.messageField.click()
        await this.messageField.press('ControlOrMeta+a')
        await this.messageField.press('Backspace')
        await this.messageField.pressSequentially(text)
    }

    /** Empties the composer. */
    async clearMessage(): Promise<void> {
        await this.messageField.click()
        await this.messageField.press('ControlOrMeta+a')
        await this.messageField.press('Backspace')
    }

    /** Alt+ArrowUp in the composer: edits the last queued message. */
    async editLatestQueuedMessageByKeyboard(): Promise<void> {
        await this.messageField.click()
        await this.messageField.press('Alt+ArrowUp')
    }

    /** The list of follow-ups that wait for the running reply to end. */
    get queuedFollowUps(): Locator {
        return this.#screen.getByRole('region', {
            name: 'Queued follow-up messages',
            exact: true,
        })
    }

    /** Every queued follow-up row. */
    get queuedMessages(): Locator {
        return this.queuedFollowUps.getByRole('listitem')
    }

    /** The queued row at `position` (1-based) of `count`. */
    queuedMessage(position: number, count: number): Locator {
        return this.queuedFollowUps.getByRole('listitem', {
            name: `Queued message ${position} of ${count}, not sent`,
            exact: true,
        })
    }

    queuedMessageSendNowButton(position: number, count: number): Locator {
        return this.queuedMessage(position, count).getByRole('button', {
            name: 'Send now',
            exact: true,
        })
    }

    queuedMessageEditButton(position: number, count: number): Locator {
        return this.queuedMessage(position, count).getByRole('button', {
            name: 'Edit queued message',
            exact: true,
        })
    }

    queuedMessageCancelEditButton(position: number, count: number): Locator {
        return this.queuedMessage(position, count).getByRole('button', {
            name: 'Cancel editing queued message',
            exact: true,
        })
    }

    queuedMessageRemoveButton(position: number, count: number): Locator {
        return this.queuedMessage(position, count).getByRole('button', {
            name: 'Remove queued message',
            exact: true,
        })
    }

    queuedMessageReorderHandle(position: number, count: number): Locator {
        return this.queuedMessage(position, count).getByRole('button', {
            name: 'Reorder queued message',
            exact: true,
        })
    }

    /** "Show all {count} queued" under a long queue. */
    showAllQueuedButton(count: number): Locator {
        return this.queuedFollowUps.getByRole('button', {
            name: `Show all ${count} queued`,
            exact: true,
        })
    }

    get showFewerQueuedButton(): Locator {
        return this.queuedFollowUps.getByRole('button', {
            name: 'Show fewer',
            exact: true,
        })
    }

    /** The messages sent into a running reply, shown in that reply. */
    get steeredMessages(): Locator {
        return this.#screen.getByRole('group', {
            name: 'Steered message',
            exact: true,
        })
    }

    /** The steered messages inside one message bubble. */
    steeredMessagesIn(message: Locator): Locator {
        return message.getByRole('group', {
            name: 'Steered message',
            exact: true,
        })
    }

    /** The steered message that shows this text. */
    steeredMessage(text: string): Locator {
        return this.steeredMessages.filter({ hasText: text })
    }

    /** Drags a queued row's reorder handle onto another queued row. */
    async moveQueuedMessage(
        from: number,
        to: number,
        count: number,
    ): Promise<void> {
        await this.queuedMessageReorderHandle(from, count).dragTo(
            this.queuedMessage(to, count),
        )
    }

    // History

    async openHistory(): Promise<void> {
        await this.historyButton.click()
    }

    /** "New chat" at the top of the opened chat history. */
    get historyNewChatButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'New chat',
            exact: true,
        })
    }

    get historyList(): Locator {
        return this.#screen.getByRole('tree', { name: 'Chats', exact: true })
    }

    get historySearchField(): Locator {
        return this.#screen.getByPlaceholder('Search chats')
    }

    /** A chat in the history list, by its title (the row adds its date). */
    historyThread(title: string | RegExp): Locator {
        return this.historyList.getByRole('button', {
            name:
                typeof title === 'string'
                    ? new RegExp(
                          `^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`,
                      )
                    : title,
        })
    }

    /**
     * A chat in the history beside a document ("This page"): rows are named
     * "<source> <title> <time>", where the source is what the chat is about.
     */
    sourceHistoryThread(source: string, title: string): Locator {
        const escape = (text: string) =>
            text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        return this.#screen
            .getByRole('button', {
                name: new RegExp(`^${escape(source)} ${escape(title)}`),
                disabled: false,
            })
            .first()
    }

    async openHistoryThread(title: string | RegExp): Promise<void> {
        await this.historyThread(title).click()
    }

    // Answers

    /** "Save as note" shows under each finished answer. */
    get finishedAnswerActions(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Save as note',
            exact: true,
        })
    }

    /**
     * Waits until the open chat shows `count` finished answers, or fails fast
     * if the chat shows an error alert instead. A live provider answers in
     * seconds; the deadline covers slow responses.
     */
    async waitForFinishedAnswers(
        count: number,
        timeoutMs = 120_000,
    ): Promise<void> {
        await this.finishedAnswerActions
            .nth(count - 1)
            .or(this.errorAlert)
            .first()
            .waitFor({ state: 'visible', timeout: timeoutMs })
        if (await this.errorAlert.first().isVisible()) {
            const messages = (await this.errorAlert.allTextContents())
                .map((text) => text.trim())
                .filter(Boolean)
            throw new Error(
                `Ask chat showed an error while waiting for answer ${count}: ${messages.join(' | ') || '(empty alert)'}`,
            )
        }
    }

    // Prompt templates

    get promptTemplates(): Locator {
        return this.#screen.getByRole('tree', {
            name: 'Prompt templates',
            exact: true,
        })
    }

    promptTemplate(title: string): Locator {
        return this.promptTemplates
            .getByRole('treeitem')
            .filter({ hasText: title })
    }

    // Model picker

    /** The composer's model button, by the model it shows. */
    modelButton(model: string): Locator {
        return this.#screen.getByRole('button', {
            name: new RegExp(
                `${model.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
            ),
        })
    }

    get modelSearchField(): Locator {
        return this.#screen.getByRole('combobox', {
            name: 'Search models',
            exact: true,
        })
    }

    /** A model of the open picker, by its name. */
    modelOption(model: string): Locator {
        return this.#screen.getByRole('option', {
            name: new RegExp(
                `^${model.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`,
            ),
        })
    }

    /** Opens the model picker and picks a model. */
    async chooseModel(model: string): Promise<void> {
        await this.#screen.getByTestId('model-selector-trigger').click()
        await this.modelOption(model).click()
    }

    get reasoningLevel(): Locator {
        return this.#screen.getByRole('combobox', {
            name: 'Reasoning level',
            exact: true,
        })
    }

    /** Picks a reasoning level in the open model picker. */
    async chooseReasoningLevel(level: string): Promise<void> {
        await this.reasoningLevel.click()
        await this.#screen
            .getByRole('option', { name: level, exact: true })
            .click()
    }

    // OpenRouter key manager (model picker → Manage models → OpenRouter key)

    /** Opens the composer's model picker, whatever model it shows. */
    async openModelPicker(): Promise<void> {
        await this.#screen.getByTestId('model-selector-trigger').click()
    }

    /** The picker's button when no provider offers models. */
    get connectProviderButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Connect provider',
            exact: true,
        })
    }

    /** Opens the OpenRouter key manager from the composer's model picker. */
    async openOpenRouterKeyManager(): Promise<void> {
        await this.openModelPicker()
        await this.#screen
            .getByRole('button', { name: 'Manage models', exact: true })
            .click()
        await this.#screen
            .getByRole('dialog', { name: 'Choose AI models' })
            .getByRole('button', { name: 'OpenRouter key', exact: true })
            .click()
    }

    get openRouterKeyField(): Locator {
        return this.#screen.getByRole('textbox', {
            name: 'OpenRouter API key',
            exact: true,
        })
    }

    get deleteOpenRouterKeyButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Delete key',
            exact: true,
        })
    }

    /** The manager's title while a working key is saved. */
    get openRouterKeyActive(): Locator {
        return this.#screen.getByText(
            'OpenRouter key active — model usage is billed by OpenRouter',
            { exact: true },
        )
    }

    // Model picker, T3 Code style: provider rail, model list, reasoning,
    // Standard/Fast and Refresh (opened with `openModelPicker()`)

    /** The open model picker popover, found by its provider rail. */
    get modelPicker(): Locator {
        return this.#screen.getByRole('dialog').filter({
            has: this.#screen.getByRole('tablist', {
                name: 'Model providers',
                exact: true,
            }),
        })
    }

    /** The composer's model button while it shows this model label. */
    modelPickerTrigger(label: string | RegExp): Locator {
        return this.#screen.getByRole('button', {
            name:
                typeof label === 'string'
                    ? new RegExp(
                          `(?:^|: )${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
                      )
                    : label,
        })
    }

    get favouritesTab(): Locator {
        return this.modelPicker.getByRole('tab', {
            name: 'Favourites',
            exact: true,
        })
    }

    /**
     * A provider's tab in the picker's rail. Its name is the provider label,
     * followed by ": <warning>" while an account of it needs reconnecting.
     */
    providerTab(label: string): Locator {
        return this.modelPicker.getByRole('tab', {
            name: new RegExp(
                `^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?::|$)`,
            ),
        })
    }

    /** A provider's tab while it warns that an account needs reconnecting. */
    providerTabWithWarning(label: string): Locator {
        return this.modelPicker.getByRole('tab', {
            name: new RegExp(
                `^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: .+`,
            ),
        })
    }

    async openProviderTab(label: string): Promise<void> {
        await this.providerTab(label).click()
    }

    async openFavouritesTab(): Promise<void> {
        await this.favouritesTab.click()
    }

    /** The OpenRouter tab's "Add OpenRouter key" empty state (no key yet). */
    get addOpenRouterKeyTitle(): Locator {
        return this.modelPicker.getByText('Add OpenRouter key', {
            exact: true,
        })
    }

    /** The "Get a key here" link of the empty state. */
    get getOpenRouterKeyLink(): Locator {
        return this.modelPicker.getByRole('link', { name: 'here', exact: true })
    }

    get saveOpenRouterKeyButton(): Locator {
        return this.modelPicker.getByRole('button', {
            name: 'Save key',
            exact: true,
        })
    }

    /** Types a key into the OpenRouter tab's key field and saves it. */
    async saveOpenRouterKeyInPicker(apiKey: string): Promise<void> {
        await this.modelPicker
            .getByRole('textbox', { name: 'OpenRouter API key', exact: true })
            .fill(apiKey)
        await this.saveOpenRouterKeyButton.click()
    }

    /** Error and warning messages shown inside the picker. */
    get modelPickerAlerts(): Locator {
        return this.modelPicker.getByRole('alert')
    }

    /** Every model row the picker's list shows. */
    get modelRows(): Locator {
        return this.modelPicker.getByRole('option')
    }

    /** The list's empty message ("No models found", or the favourites hint). */
    modelListEmptyMessage(text: string): Locator {
        return this.modelPicker.getByText(text, { exact: true })
    }

    /**
     * The rows the picker's list shows, read from the screen: the model's
     * name and, for OpenRouter models, its input and output price per
     * million tokens (null when the row shows no price).
     */
    async visibleModelRows(): Promise<
        Array<{
            name: string
            inputPrice: number | null
            outputPrice: number | null
        }>
    > {
        const texts = await this.modelRows.allTextContents()
        return texts.map((text) => {
            const [name = '', ...prices] = text.split('$')
            const values = prices.map((price) =>
                Number.parseFloat(price.replace(/[^\d.].*$/, '')),
            )
            return {
                name: name.replace(/⌥\d$|Alt\+\d$/, '').trim(),
                inputPrice: values.length === 2 ? values[0]! : null,
                outputPrice: values.length === 2 ? values[1]! : null,
            }
        })
    }

    /** The star button of a model row ("Add to" or "Remove from favourites"). */
    favouriteButton(model: string): Locator {
        return this.modelOption(model).getByRole('button', {
            name: /^(?:Add to|Remove from) favourites$/,
        })
    }

    /** Stars or unstars a model row of the open picker. */
    async toggleFavourite(model: string): Promise<void> {
        await this.modelOption(model).hover()
        await this.favouriteButton(model).click()
    }

    /** Alt+<position> in the open picker's search field: picks that favourite. */
    async pressFavouriteHotkeyInPicker(position: number): Promise<void> {
        await this.modelSearchField.press(`Alt+${position}`)
    }

    /** Alt+<position> in the chat message field: picks that favourite. */
    async pressFavouriteHotkeyInMessageField(position: number): Promise<void> {
        await this.messageField.click()
        await this.messageField.press(`Alt+${position}`)
    }

    /** Picks a model row of the open picker. */
    async pickModel(model: string): Promise<void> {
        await this.modelOption(model).click()
    }

    get sortModelsButton(): Locator {
        return this.modelPicker.getByRole('button', {
            name: 'Sort models',
            exact: true,
        })
    }

    /** Picks an order in the OpenRouter tab's sort menu ("Name (A-Z)", …). */
    async sortModelsBy(option: string): Promise<void> {
        await this.sortModelsButton.click()
        await this.#screen
            .getByRole('menu', { name: 'Sort models', exact: true })
            .getByRole('menuitemradio', { name: option, exact: true })
            .click()
    }

    /** One level of the picker's "Reasoning level" group ("Extra High", …). */
    reasoningLevelButton(level: string): Locator {
        return this.modelPicker
            .getByRole('group', { name: 'Reasoning level', exact: true })
            .getByRole('button', { name: level, exact: true })
    }

    /** The levels the picker offers for the selected model, in order. */
    async reasoningLevelOptions(): Promise<string[]> {
        return (
            await this.modelPicker
                .getByRole('group', { name: 'Reasoning level', exact: true })
                .getByRole('button')
                .allTextContents()
        ).map((text) => text.trim())
    }

    async chooseReasoningLevelInPicker(level: string): Promise<void> {
        await this.reasoningLevelButton(level).click()
    }

    get standardSpeedButton(): Locator {
        return this.modelPicker
            .getByRole('group', { name: 'Speed', exact: true })
            .getByRole('button', { name: 'Standard', exact: true })
    }

    /** Fast, while the selected model offers it. */
    get fastSpeedButton(): Locator {
        return this.modelPicker
            .getByRole('group', { name: 'Speed', exact: true })
            .getByRole('button', { name: 'Fast', exact: true })
    }

    /** The disabled Fast button of a model without fast mode. */
    get fastModeUnavailableButton(): Locator {
        return this.modelPicker.getByRole('button', {
            name: 'Fast mode unavailable',
            exact: true,
        })
    }

    get refreshModelsButton(): Locator {
        return this.modelPicker.getByRole('button', {
            name: 'Refresh',
            exact: true,
        })
    }

    /** Refresh while the model lists reload (its spinner reads "Loading"). */
    get refreshingModelsButton(): Locator {
        return this.modelPicker.getByRole('button', {
            name: 'Loading Refresh',
            exact: true,
        })
    }

    /** The "Reconnect" action of a provider tab's warning. */
    get reconnectProviderButton(): Locator {
        return this.modelPicker.getByRole('button', {
            name: 'Reconnect',
            exact: true,
        })
    }

    /** The composer's globe toggle for the provider's own web search. */
    get includeWebResultsButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Include web results',
            exact: true,
        })
    }

    /** The globe toggle's tooltip, "Include web results: on" or ": off". */
    includeWebResultsTooltip(state: 'on' | 'off'): Locator {
        return this.#screen.getByText(`Include web results: ${state}`, {
            exact: true,
        })
    }

    // References

    /** A citation in an answer by its number: "Reference <n>: …". */
    citation(n: number): Locator {
        return this.#screen
            .getByRole('button', { name: new RegExp(`^Reference ${n}: `) })
            .first()
    }

    get addReferenceButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Add reference',
            exact: true,
        })
    }

    /** The search dialog that "Add reference" opens. */
    get referencePicker(): Locator {
        return this.#screen.getByRole('dialog').filter({
            has: this.#screen.getByRole('textbox', {
                name: 'Search',
                exact: true,
            }),
        })
    }

    /** Opens "Add reference" and picks a saved item by its title. */
    async addReference(title: string): Promise<void> {
        await this.addReferenceButton.click()
        await this.referencePicker
            .getByRole('article', { name: title, exact: true })
            .click()
    }

    /** The reference chips in the composer. */
    get referenceChips(): Locator {
        return this.#screen.getByRole('button', { name: /^Open page: / })
    }

    /** The preview card a reference opens: the referenced item's card. */
    referencePreviewCard(title: string): Locator {
        return this.#screen
            .getByRole('dialog')
            .getByRole('article', { name: title, exact: true })
    }

    referenceChip(title: string): Locator {
        return this.#screen.getByRole('button', {
            name: `Open page: ${title}`,
            exact: true,
        })
    }

    // Copy button under a message, with its format menu

    /** The Copy button inside one message bubble. */
    messageCopyButton(message: Locator): Locator {
        return message.getByRole('button', { name: 'Copy', exact: true })
    }

    /** The same button after a copy, until it resets. */
    messageCopiedButton(message: Locator): Locator {
        return message.getByRole('button', { name: 'Copied', exact: true })
    }

    /** Opens the message's Copy menu and picks a format. */
    async copyMessageAs(
        message: Locator,
        format: 'Markdown' | 'HTML' | 'Rich Text',
    ): Promise<void> {
        await this.messageCopyButton(message).click()
        await this.#screen
            .getByRole('menu', { name: 'Copy format', exact: true })
            .getByRole('menuitem', { name: format, exact: true })
            .click()
    }

    /** What the system clipboard holds now, per MIME type. */
    async readClipboard(): Promise<{
        plainText: string | null
        html: string | null
    }> {
        return this.#browser.evaluate(async () => {
            const items = await navigator.clipboard.read()
            const readType = async (type: string) => {
                const item = items.find((entry) => entry.types.includes(type))
                return item ? (await item.getType(type)).text() : null
            }
            return {
                plainText: await readType('text/plain'),
                html: await readType('text/html'),
            }
        })
    }
}
