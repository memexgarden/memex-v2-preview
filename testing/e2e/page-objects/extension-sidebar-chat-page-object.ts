import type { Locator } from 'e2e'

/**
 * The AI chat ("Ask") inside the extension's in-page sidebar: its composer,
 * the references attached to the message, and the answers. Build it on
 * `extension.inPage(browser)`. Locates by role and name only; never asserts.
 */
export class ExtensionSidebarChatPageObject {
    readonly messageField: Locator
    readonly sendButton: Locator
    readonly stopButton: Locator
    /** One per finished answer ("Save as note" shows under each). */
    readonly finishedAnswers: Locator
    readonly messages: Locator
    readonly errorAlert: Locator
    /** The overlay that asks an account without an AI provider to connect one. */
    readonly connectAiPrompt: Locator

    constructor(readonly inPage: Locator) {
        this.messageField = inPage
            .getByRole('textbox', { name: 'Chat message', exact: true })
            .last()
        this.sendButton = inPage.getByRole('button', {
            name: 'Send',
            exact: true,
        })
        this.stopButton = inPage.getByRole('button', {
            name: 'Stop generating',
            exact: true,
        })
        this.finishedAnswers = inPage.getByRole('button', {
            name: 'Save as note',
            exact: true,
        })
        this.messages = inPage.getByRole('article')
        this.errorAlert = inPage.getByRole('alert')
        this.connectAiPrompt = inPage.getByText(/connect your AI/i)
    }

    /** Types into the composer and sends. */
    async ask(text: string): Promise<void> {
        await this.messageField.tap()
        await this.messageField.pressSequentially(text)
        await this.sendButton.tap()
    }

    /**
     * Waits until the chat shows `count` finished answers, or fails fast if
     * the chat shows an error alert instead (live provider).
     */
    async waitForFinishedAnswers(
        count: number,
        timeoutMs = 150_000,
    ): Promise<void> {
        await this.finishedAnswers
            .nth(count - 1)
            .or(this.errorAlert)
            .first()
            .waitFor({ state: 'visible', timeout: timeoutMs })
        if (await this.errorAlert.first().isVisible()) {
            const messages = (await this.errorAlert.allTextContents())
                .map((text) => text.trim())
                .filter(Boolean)
            throw new Error(
                `Sidebar chat showed an error while waiting for answer ${count}: ${messages.join(' | ') || '(empty alert)'}`,
            )
        }
    }
    /** The chat's "History" button (opens the list of chats). */
    get historyButton(): Locator {
        return this.inPage
            .getByRole('button', { name: 'History', exact: true })
            .first()
    }

    /**
     * A chat in the history list: rows are named "<source> <title> <time>",
     * where the source is the page the chat is about. The open chat's row is
     * disabled, so only other chats match; the newest comes first.
     */
    historyThread(source: string, title: string): Locator {
        const escape = (text: string) =>
            text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        return this.inPage
            .getByRole('button', {
                name: new RegExp(`^${escape(source)} ${escape(title)}`),
                disabled: false,
            })
            .first()
    }

    /**
     * A citation in an answer, by the start of the cited passage: its chip
     * is named "Reference <n>: <passage>".
     */
    reference(passageStart: string): Locator {
        const escaped = passageStart.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        return this.inPage
            .getByRole('button', {
                name: new RegExp(`^Reference \\d+: ${escaped}`),
            })
            .first()
    }

    /** A citation in an answer by its number: "Reference <n>: …". */
    referenceNumber(n: number): Locator {
        return this.inPage
            .getByRole('button', { name: new RegExp(`^Reference ${n}: `) })
            .first()
    }

    /** The thread's list of messages ("Chat messages"). */
    get chatLog(): Locator {
        return this.inPage.getByLabel('Chat messages', { exact: true })
    }

    /**
     * The sent user messages, oldest first: each shows its text in a "Chat
     * message" editor inside the thread (answers render as plain text; the
     * composer sits below the thread).
     */
    get userMessages(): Locator {
        return this.chatLog.getByRole('textbox', {
            name: 'Chat message',
            exact: true,
        })
    }

    /** "Edit message" of the n-th (0-based) sent user message. */
    editMessage(index: number): Locator {
        return this.chatLog
            .getByRole('button', { name: 'Edit message', exact: true })
            .nth(index)
    }

    /**
     * A reference chip inside an editor, by (part of) its name: chips are
     * buttons named "Open <kind>: <label>".
     */
    referenceIn(field: Locator, label: string): Locator {
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        return field
            .getByRole('button', {
                name: new RegExp(`^Open [^:]+: .*${escaped}`),
            })
            .first()
    }

    /**
     * Every chat editor holding `text`: sent messages and the composer. (The
     * composer hides while an instant ask runs, so it is matched only when
     * it shows.)
     */
    chatEditorsWithText(text: string): Locator {
        return this.inPage
            .getByRole('textbox', { name: 'Chat message', exact: true })
            .filter({ hasText: text })
    }

    /** The alert a failed send shows ("Could not send message"). */
    get sendFailedAlert(): Locator {
        return this.inPage
            .getByRole('alert')
            .filter({ hasText: 'Could not send message' })
    }

    /** Sends what the composer already holds (no typing). */
    async send(): Promise<void> {
        await this.sendButton.tap()
    }

    /** Opens a citation: clicks its chip. */
    async openReference(passageStart: string): Promise<void> {
        await this.reference(passageStart).click()
    }
}
