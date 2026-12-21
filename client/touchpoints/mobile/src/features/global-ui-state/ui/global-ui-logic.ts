import { Logic } from '@app/common/features/core/logic/logic'
import type { AppDependencies } from '~/setup/types'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { AuthLogicPlugin } from '~/features/auth/ui/global-logic-plugin'
import type { StoredShellTheme } from '../storage'
import type { ShellColorThemePreference } from '../storage/types'

export interface GlobalUIState {
    loadState: TaskState
    loadError: string | null
    storedColorThemeState: TaskState
    storedColorThemeError: string | null
    colorTheme: 'light' | 'dark'
    colorThemePreference: ShellColorThemePreference
    hasLoadedStoredColorTheme: boolean
}

type Plugins = {
    auth: AuthLogicPlugin
}

type GlobalUIEventType = { type: 'testEvent' }

function resolveSystemColorTheme(
    colorScheme: ReturnType<
        AppDependencies['services']['appLifecycle']['getSystemColorScheme']
    >,
): GlobalUIState['colorTheme'] {
    return colorScheme === 'dark' ? 'dark' : 'light'
}

function resolveStoredTheme(
    stored: StoredShellTheme | undefined,
    appLifecycle: AppDependencies['services']['appLifecycle'],
): Pick<GlobalUIState, 'colorTheme' | 'colorThemePreference'> {
    const preference = stored?.colorThemePreference ?? stored?.colorTheme
    return {
        colorTheme:
            preference === 'system'
                ? resolveSystemColorTheme(appLifecycle.getSystemColorScheme())
                : (stored?.colorTheme ?? preference ?? 'light'),
        colorThemePreference: preference ?? 'light',
    }
}

export class GlobalUILogic extends Logic<
    AppDependencies,
    GlobalUIState,
    GlobalUIEventType,
    Plugins
> {
    private storedColorTheme: GlobalUIState['colorTheme'] | null = null
    private storedColorThemePreference: ShellColorThemePreference | null = null
    private shouldRejectStartupWebThemeSync = false

    constructor(deps: AppDependencies) {
        const stored = deps.preloadedTheme
        super({
            deps,
            initialState: {
                ...resolveStoredTheme(stored, deps.services.appLifecycle),
                hasLoadedStoredColorTheme: stored !== undefined,
                loadState: 'pristine',
                loadError: null,
                storedColorThemeState: stored ? 'success' : 'pristine',
                storedColorThemeError: null,
            },
            plugins: {
                auth: () =>
                    new AuthLogicPlugin({
                        services: deps.services,
                        background: deps.background,
                    }),
            },
        })
        if (stored) this.rememberStoredTheme(stored)
    }

    private rememberStoredTheme({
        colorTheme,
        colorThemePreference,
    }: StoredShellTheme) {
        this.storedColorTheme = colorTheme
        this.storedColorThemePreference = colorThemePreference ?? colorTheme
        this.shouldRejectStartupWebThemeSync =
            this.storedColorThemePreference != null
    }

    protected async onInitialize() {
        await this.executeTask('load', async () => {
            await Promise.all([
                this.deps.preloadedTheme
                    ? undefined
                    : this.loadStoredColorTheme(),
                this.plugins.auth.loadNativeAuthSession(),
            ])
            if (this.signal.aborted) return

            const errors = [
                this.state.storedColorThemeError,
                this.plugins.auth.state.nativeAuthSessionError,
            ].filter((error) => error != null)
            if (errors.length > 0) {
                throw new Error(errors.join('\n'))
            }
        })
    }

    toggleColorTheme = () => {
        const nextTheme = this.state.colorTheme === 'light' ? 'dark' : 'light'

        if (this.state.colorThemePreference === 'system') {
            this.setSystemColorTheme(nextTheme)
            return
        }

        this.setColorTheme(nextTheme)
    }

    setColorTheme = (colorTheme: GlobalUIState['colorTheme']) => {
        this.shouldRejectStartupWebThemeSync = false
        this.persistColorTheme(colorTheme, colorTheme)

        if (
            this.state.colorTheme === colorTheme &&
            this.state.colorThemePreference === colorTheme
        ) {
            return
        }

        this.setState({ colorTheme, colorThemePreference: colorTheme })
    }

    setColorThemeFromWebRuntime = (
        colorTheme: GlobalUIState['colorTheme'],
        colorThemePreference: ShellColorThemePreference = colorTheme,
    ) => {
        if (
            this.shouldRejectStartupWebThemeSync &&
            ((this.storedColorThemePreference &&
                colorThemePreference !== this.storedColorThemePreference) ||
                (!this.storedColorThemePreference &&
                    this.storedColorTheme &&
                    colorTheme !== this.storedColorTheme))
        ) {
            return
        }

        this.shouldRejectStartupWebThemeSync = false
        this.persistColorTheme(colorTheme, colorThemePreference)

        if (
            this.state.colorTheme === colorTheme &&
            this.state.colorThemePreference === colorThemePreference
        ) {
            return
        }

        this.setState({ colorTheme, colorThemePreference })
    }

    /** Follows the OS color scheme once the stored theme preference is loaded. */
    applySystemColorScheme = (colorScheme: GlobalUIState['colorTheme']) => {
        if (!this.state.hasLoadedStoredColorTheme) {
            return
        }
        this.setSystemColorTheme(colorScheme)
    }

    setSystemColorTheme = (colorTheme: GlobalUIState['colorTheme']) => {
        if (this.state.colorThemePreference !== 'system') {
            return
        }

        this.shouldRejectStartupWebThemeSync = false
        this.persistColorTheme(colorTheme, 'system')

        if (this.state.colorTheme === colorTheme) {
            return
        }

        this.setState({ colorTheme })
    }

    private async loadStoredColorTheme() {
        const { signal } = this
        await this.executeTask('storedColorTheme', async () => {
            try {
                const [colorTheme, colorThemePreference] = await Promise.all([
                    this.deps.background.globalUI.getColorTheme(),
                    this.deps.background.globalUI.getColorThemePreference(),
                ])
                if (signal.aborted) return
                const stored = { colorTheme, colorThemePreference }
                this.rememberStoredTheme(stored)
                if (colorTheme || colorThemePreference) {
                    this.setState(
                        resolveStoredTheme(
                            stored,
                            this.deps.services.appLifecycle,
                        ),
                    )
                }
            } catch (error) {
                if (!signal.aborted) {
                    this.deps.services.errorHandling.captureError(error, {
                        context: 'Failed to load mobile shell color theme',
                        errorClass: 'yellow',
                    })
                }
                throw error
            } finally {
                if (!signal.aborted) {
                    this.setState({ hasLoadedStoredColorTheme: true })
                }
            }
        })
    }

    private persistColorTheme(
        colorTheme: GlobalUIState['colorTheme'],
        colorThemePreference: ShellColorThemePreference,
    ) {
        void Promise.all([
            this.deps.background.globalUI.setColorTheme(colorTheme),
            this.deps.background.globalUI.setColorThemePreference(
                colorThemePreference,
            ),
        ]).catch((error) => {
            this.deps.services.errorHandling.captureError(error, {
                context: 'Failed to persist mobile shell color theme',
                errorClass: 'yellow',
            })
        })
    }
}
