import { Logic } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'

export interface DashboardSettingsOverlayBodyInputs {
    searchQuery: string | undefined
}

export interface DashboardSettingsOverlayBodyDeps {
    services: Pick<ExtUIContextType['services'], 'logger'>
    events: ExtUIContextType['events']
    settingsLogic: ExtUIContextType['globalLogic']['plugins']['settings']
    initialInputs: DashboardSettingsOverlayBodyInputs
}

/** Loads the settings for the settings overlay and passes it the search query. */
export class DashboardSettingsOverlayBodyLogic extends Logic<
    DashboardSettingsOverlayBodyDeps,
    Record<string, never>
> {
    constructor(deps: DashboardSettingsOverlayBodyDeps) {
        super({ deps, initialState: {} })
    }

    protected async onInitialize(): Promise<void> {
        this.sendSearchQuery()
        this.registerCleanup(
            this.deps.settingsLogic.subscribe(() =>
                this.loadSettingsIfNeeded(),
            ),
        )
        this.loadSettingsIfNeeded()
    }

    protected onInputsChange(
        previous: DashboardSettingsOverlayBodyInputs,
    ): void {
        if (previous.searchQuery !== this.currentInputs.searchQuery) {
            this.sendSearchQuery()
        }
    }

    /** The settings view listens for this once it is mounted. */
    private sendSearchQuery(): void {
        const searchQuery = this.currentInputs.searchQuery
        if (searchQuery == null) {
            return
        }
        this.deps.events.emitDetached({
            type: 'updateSettingsSearchQuery',
            searchQuery,
        })
    }

    /** Loads once: a settled load, including an error, is not retried here. */
    private loadSettingsIfNeeded(): void {
        const { settings, settingsLoadState } = this.deps.settingsLogic.state
        if (settings != null || settingsLoadState !== 'pristine') {
            return
        }
        this.deps.settingsLogic.loadSettings().catch((error: unknown) => {
            this.deps.services.logger.error(
                'Failed to load settings for the overlay',
                { error },
            )
        })
    }
}
