import type { NavigateFunction } from 'react-router-dom'
import {
    buildSharedReadPath,
    type SharedLinkUrlMode,
} from '@app/common/features/sharing/shared-link-url'
import { ANONYMOUS_LANDING_DEMO_QUERY_PARAM } from '@app/common/features/demo-mode/types'
import {
    LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
    LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
} from './website/features/landing-demo-toast/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { OptionsContextType } from '@/options-script/types'
import {
    resolveReadRouteTarget,
    type ReadRouteResolution,
} from './read-route-resolution'

type ReadRouteLogicInputs = {
    targetKind: 'content' | 'externalUrl'
    targetContentId: string | undefined
    targetUrl: string | undefined
    targetMode: SharedLinkUrlMode
    targetInviteToken: string | undefined
    targetSharedResourceId: string | undefined
    pageInteractions: OptionsContextType['bgModules']['pageInteractions']
    search: OptionsContextType['bgModules']['search']
    locationSearch: string
    navigate: NavigateFunction
}

interface ReadRouteDeps {
    initialInputs: ReadRouteLogicInputs
    loadImportUrlToLibrary(): Promise<{
        importUrlToLibrary(params: {
            url: string
            pageInteractions: ReadRouteLogicInputs['pageInteractions']
        }): Promise<{ libraryEntryId: string }>
    }>
}

/**
 * Resolves the read route's target, imports an external URL into the library,
 * and replaces the route id with the user's library entry once it is known.
 */
export class ReadRouteLogic extends Logic<
    ReadRouteDeps,
    { resolution: ReadRouteResolution | null }
> {
    private resolveRunId = 0
    private lookupRunId = 0
    private importRunId = 0

    constructor(deps: ReadRouteDeps) {
        const inputs = deps.initialInputs
        super({
            deps,
            initialState: {
                resolution:
                    inputs.targetKind === 'externalUrl'
                        ? {
                              kind: 'reader',
                              url: inputs.targetUrl ?? '',
                              mode: inputs.targetMode,
                              inviteToken: inputs.targetInviteToken,
                          }
                        : null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.resolveTarget()
        this.importExternalUrl()
    }

    protected onInputsChange(previous: ReadRouteLogicInputs): void {
        const inputs = this.currentInputs
        const targetChanged =
            previous.targetKind !== inputs.targetKind ||
            previous.targetContentId !== inputs.targetContentId ||
            previous.targetUrl !== inputs.targetUrl ||
            previous.targetMode !== inputs.targetMode ||
            previous.targetInviteToken !== inputs.targetInviteToken ||
            previous.targetSharedResourceId !== inputs.targetSharedResourceId ||
            previous.pageInteractions !== inputs.pageInteractions ||
            previous.search !== inputs.search
        if (
            previous.targetKind !== inputs.targetKind ||
            previous.targetUrl !== inputs.targetUrl ||
            previous.pageInteractions !== inputs.pageInteractions
        ) {
            this.importExternalUrl()
        }
        if (targetChanged) {
            this.resolveTarget()
            return
        }
        if (
            previous.locationSearch !== inputs.locationSearch ||
            previous.navigate !== inputs.navigate
        ) {
            this.lookUpLibraryEntry()
        }
    }

    /** Called by the reader after it saves the route's content. */
    handleSavedContentEntityId = (contentId: string): void => {
        const runId = this.resolveRunId
        if (this.shouldPreservePublicLibraryEntryRoute()) {
            return
        }

        const signal = this.signal
        void this.currentInputs.pageInteractions
            .getCurrentUserLibraryEntryIdForContentId({
                contentEntityId: contentId,
            })
            .then((libraryEntryId) => {
                // Dropped after leaving the route or opening another target.
                if (
                    runId === this.resolveRunId &&
                    !signal.aborted &&
                    libraryEntryId
                ) {
                    this.replaceReaderRouteContentId(libraryEntryId)
                }
            })
    }

    private resolveTarget(): void {
        this.resolveRunId += 1
        const runId = this.resolveRunId
        const inputs = this.currentInputs
        if (inputs.targetKind === 'externalUrl') {
            this.applyResolution({
                kind: 'reader',
                url: inputs.targetUrl ?? '',
                mode: inputs.targetMode,
                inviteToken: inputs.targetInviteToken,
            })
            return
        }

        const target = {
            kind: 'content' as const,
            contentId: inputs.targetContentId ?? '',
            mode: inputs.targetMode,
            inviteToken: inputs.targetInviteToken,
            sharedResourceId: inputs.targetSharedResourceId,
        }
        const signal = this.signal
        this.applyResolution(null)
        const isCurrent = () => runId === this.resolveRunId && !signal.aborted
        void resolveReadRouteTarget({
            pageInteractions: inputs.pageInteractions,
            search: inputs.search,
            target,
        })
            .then((resolution) => {
                if (isCurrent()) {
                    this.applyResolution(resolution)
                }
            })
            .catch(() => {
                if (isCurrent()) {
                    this.applyResolution({
                        kind: 'reader',
                        contentId: target.contentId,
                        mode: target.mode,
                        inviteToken: target.inviteToken,
                        sharedResourceId: target.sharedResourceId,
                    })
                }
            })
    }

    private applyResolution(resolution: ReadRouteResolution | null): void {
        this.setState({ resolution })
        this.lookUpLibraryEntry()
    }

    /** Replaces the route id with the user's own library entry for the content. */
    private lookUpLibraryEntry(): void {
        this.lookupRunId += 1
        const runId = this.lookupRunId
        const { resolution } = this.state
        if (
            resolution?.kind !== 'reader' ||
            !resolution.contentId ||
            this.shouldPreservePublicLibraryEntryRoute()
        ) {
            return
        }

        const signal = this.signal
        void this.currentInputs.pageInteractions
            .getCurrentUserLibraryEntryIdForContentId({
                contentEntityId: resolution.contentId,
            })
            .then((libraryEntryId) => {
                if (
                    runId === this.lookupRunId &&
                    !signal.aborted &&
                    libraryEntryId &&
                    libraryEntryId !== this.currentInputs.targetContentId
                ) {
                    this.replaceReaderRouteContentId(libraryEntryId)
                }
            })
    }

    private importExternalUrl(): void {
        this.importRunId += 1
        const runId = this.importRunId
        const { targetKind, targetUrl, pageInteractions } = this.currentInputs
        if (targetKind !== 'externalUrl' || !targetUrl) {
            return
        }

        const signal = this.signal
        void (async () => {
            const { importUrlToLibrary } =
                await this.deps.loadImportUrlToLibrary()
            const { libraryEntryId } = await importUrlToLibrary({
                url: targetUrl,
                pageInteractions,
            })
            if (runId === this.importRunId && !signal.aborted) {
                this.replaceReaderRouteContentId(libraryEntryId)
            }
        })().catch((error) => {
            console.error('Failed to import reader URL', error)
        })
    }

    private shouldPreservePublicLibraryEntryRoute(): boolean {
        const inputs = this.currentInputs
        const { resolution } = this.state
        return (
            inputs.targetKind === 'content' &&
            !inputs.targetInviteToken &&
            !inputs.targetSharedResourceId &&
            resolution?.kind === 'reader' &&
            resolution.sharedResourceId != null
        )
    }

    private replaceReaderRouteContentId(contentId: string): void {
        const { resolution } = this.state
        const reader = resolution?.kind === 'reader' ? resolution : null
        const { locationSearch, navigate } = this.currentInputs
        const nextPath = new URL(
            buildSharedReadPath({
                contentId,
                mode: reader?.mode ?? 'notes',
                inviteToken: reader?.inviteToken,
                sharedResourceId: reader?.sharedResourceId,
            }),
            window.location.origin,
        )
        const currentParams = new URLSearchParams(locationSearch)
        for (const key of [
            ANONYMOUS_LANDING_DEMO_QUERY_PARAM,
            LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
            LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
        ]) {
            const value = currentParams.get(key)
            if (value != null) {
                nextPath.searchParams.set(key, value)
            }
        }

        navigate(`${nextPath.pathname}${nextPath.search}`, {
            replace: true,
        })
    }
}
