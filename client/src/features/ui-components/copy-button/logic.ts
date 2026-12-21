import { Logic } from '@app/common/features/core/logic/logic'
import type { ClipboardServiceInterface } from '@/services/clipboard'
import { copyTextToClipboard } from '@/utils/clipboard'

const COPY_FEEDBACK_DURATION_MS = 2_000

export interface CopyFeedbackLogicDependencies {
    clipboard: ClipboardServiceInterface
    browserWindow: Window
}

export interface CopyFeedbackLogicProps {
    textToCopy: string
    urlToOpen?: string
}

export class CopyFeedbackLogic extends Logic<
    CopyFeedbackLogicDependencies & { initialInputs: CopyFeedbackLogicProps },
    { isCopied: boolean }
> {
    private resetTimerId: number | null = null

    constructor(
        deps: CopyFeedbackLogicDependencies & {
            initialInputs: CopyFeedbackLogicProps
        },
    ) {
        super({ deps, initialState: { isCopied: false } })
    }

    copy = async (): Promise<void> => {
        const { textToCopy, urlToOpen } = this.currentInputs
        const copyOperation = copyTextToClipboard(
            this.deps.clipboard,
            textToCopy,
        )
        // Reserve the tab during the click, then navigate after copying succeeds.
        const loginWindow = urlToOpen
            ? this.deps.browserWindow.open('about:blank', '_blank')
            : null
        if (loginWindow) loginWindow.opener = null
        try {
            await copyOperation
            if (loginWindow && urlToOpen) {
                loginWindow.location.replace(urlToOpen)
            }
        } catch (error) {
            loginWindow?.close()
            throw error
        }
        if (this.signal.aborted) return
        this.setState({ isCopied: true })
        if (this.resetTimerId != null) {
            this.deps.browserWindow.clearTimeout(this.resetTimerId)
        }
        this.resetTimerId = this.deps.browserWindow.setTimeout(() => {
            this.resetTimerId = null
            this.setState({ isCopied: false })
        }, COPY_FEEDBACK_DURATION_MS)
    }

    protected async onCleanup(): Promise<void> {
        if (this.resetTimerId != null) {
            this.deps.browserWindow.clearTimeout(this.resetTimerId)
            this.resetTimerId = null
        }
    }
}
