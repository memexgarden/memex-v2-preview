import { Effect } from 'effect'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import { runTask } from '@app/common/features/core/logic/logic-task'
import { parseConnectInstanceFrameMessage } from '@app/common/features/memex-services/contracts'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { getBootstrappedDocumentThemeSync } from '@/utils/ui-theme-bootstrap'
import type {
    AdminUpdateCredentials,
    AdminUpdateServiceInterface,
} from '../../services/types'

export type MemexGardenFrameState = {
    /** memex.garden in a frame: the sign-in and the credit packs. Empty when closed. */
    frameUrl: string
    /** As the framed page reports it; 0 until it shows something. */
    frameHeight: number
    error: string | null
    leaveState: TaskState
    leaveError: string | null
}

type Dependencies = {
    adminUpdate: AdminUpdateServiceInterface
    errorHandling: ErrorHandlingBackgroundRemoteInterface
}

type Session = {
    credentials: () => Effect.Effect<AdminUpdateCredentials, unknown>
    /** The server keeps the account; the frame has closed. */
    onConnected: () => void
}

/**
 * The memex.garden frame that connects the account of this server. The AI
 * search setup and the account setting share it, so both save the same
 * setting. Everything in the frame is a page of memex.garden.
 */
export class MemexGardenFramePlugin extends LogicPlugin<
    Dependencies,
    MemexGardenFrameState
> {
    private session: Session | null = null
    /** The saving of the connection that the framed page has announced. */
    private connection: Promise<boolean> | null = null

    constructor(deps: Dependencies) {
        super({
            deps,
            initialState: {
                frameUrl: '',
                frameHeight: 0,
                error: null,
                leaveState: 'pristine',
                leaveError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        window.addEventListener('message', this.handleFrameMessage, {
            signal: this.signal,
        })
    }

    /** Asks the server for a connect link; the caller reports and shows a failure. */
    openEffect(session: Session): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const credentials = yield* session.credentials()
            const { connectUrl } = yield* Effect.tryPromise({
                try: () =>
                    this.deps.adminUpdate.requestMemexServices(credentials),
                catch: (error) => error,
            })
            this.session = session
            this.connection = null
            this.setState({
                frameUrl: this.withTheme(connectUrl),
                frameHeight: 0,
                error: null,
            })
        })
    }

    /** A connection works also when the admin leaves before buying credits. */
    close = (): void => {
        const { session, connection } = this
        this.session = null
        this.connection = null
        this.setState({ frameUrl: '', frameHeight: 0, error: null })
        if (session && connection) session.onConnected()
    }

    private handleFrameMessage = (event: MessageEvent<unknown>): void => {
        const { frameUrl } = this.state
        if (!frameUrl || event.origin !== new URL(frameUrl).origin) return
        const message = parseConnectInstanceFrameMessage(event.data)
        switch (message?.type) {
            case 'memex-services:height':
                this.setState({ frameHeight: message.height })
                break
            case 'memex-services:connected':
                void this.saveConnection()
                break
            case 'memex-services:done':
                void this.leave()
        }
    }

    /** Asks the server to keep the connection, which it checks with memex.garden. */
    private saveConnection(): Promise<boolean> {
        const { session } = this
        if (!session) return Promise.resolve(false)
        this.connection ??= runTask({
            task: () => this.saveConnectionEffect(session),
            signal: this.signal,
            deps: this.deps,
            name: 'saveConnection',
        }).then((outcome) => outcome.kind === 'success')
        return this.connection
    }

    private saveConnectionEffect(
        session: Session,
    ): Effect.Effect<void, unknown> {
        // Rule W: saving the approved memex.garden connection finishes after unmount.
        return Effect.uninterruptible(
            Effect.gen({ self: this }, function* () {
                const credentials = yield* session.credentials()
                const { balanceMicros } = yield* Effect.tryPromise({
                    try: (requestSignal) =>
                        this.deps.adminUpdate.confirmMemexServices({
                            ...credentials,
                            signal: requestSignal,
                        }),
                    catch: (error) => error,
                })
                if (balanceMicros === null) {
                    return yield* Effect.fail(
                        new Error(
                            'memex.garden does not know this server yet. Try again.',
                        ),
                    )
                }
            }).pipe(
                Effect.tapError((error) =>
                    Effect.sync(() => {
                        this.connection = null
                        // oxlint-disable-next-line architecture/logic-signal -- A failure is reported also when the page has closed.
                        this.deps.errorHandling.events.emitDetached({
                            type: 'captureError',
                            error,
                            options: {
                                context:
                                    'self-hosting:memex-account-save-connection',
                                errorClass: 'yellow',
                            },
                        })
                        this.setState({
                            error:
                                error instanceof Error
                                    ? error.message
                                    : String(error),
                        })
                    }),
                ),
            ),
        )
    }

    leave = (): Promise<void> =>
        this.executeTask('leave', () =>
            Effect.gen({ self: this }, function* () {
                const signal = this.signal
                this.setState({ error: null })
                const saved = yield* Effect.promise(() => this.saveConnection())
                if (!saved || signal.aborted) return
                this.close()
            }),
        )

    /** The frame cannot see the theme of this page. */
    private withTheme(href: string): string {
        const url = new URL(href)
        url.searchParams.set(
            'uiTheme',
            getBootstrappedDocumentThemeSync() ?? 'light',
        )
        return url.href
    }
}
