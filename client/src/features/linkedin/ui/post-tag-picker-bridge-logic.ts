import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { FrontendLogicProps } from '@/features/core/logic/types'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import type { ExtUIEvent } from '@/ui-scripts/types'

export const LINKEDIN_TAG_PICKER_OVERLAY_Z_INDEX = 2147483647

export interface LinkedInPostTagPickerRequest {
    postUrl: string
    targetElement: HTMLElement
    requestKey: number
}

export interface LinkedInPostTagPickerBridgeLogicState {
    request: LinkedInPostTagPickerRequest | null
    savingTagId: string | null
}

type AppDeps = FrontendLogicProps<never, never, 'background'>

type LinkedInPostTagPickerBridgeLogicDeps = Omit<
    AppDeps,
    'api' | 'services'
> & {
    services: { logger: LoggerServiceInterface }
    api: {
        background: Pick<
            NonNullable<AppDeps['api']['background']>,
            'pageInteractions'
        >
    }
}

interface LinkedInPostTagPickerBridgeLogicInputs {
    events: EventEmitter<ExtUIEvent>
    now(): number
    overlayHost: HTMLElement | null
}

export class LinkedInPostTagPickerBridgeLogic extends LogicWithRPC<
    LinkedInPostTagPickerBridgeLogicDeps & {
        initialInputs: LinkedInPostTagPickerBridgeLogicInputs
    },
    LinkedInPostTagPickerBridgeLogicState,
    never,
    { events: EventEmitter<never> }
> {
    remoteInterface = { events: this.events }

    private disconnectEvents: (() => void) | null = null

    private saveInFlight = false
    private readonly pendingSaves = new WeakMap<
        HTMLElement,
        LinkedInPostTagPickerRequest
    >()
    private elevatedOverlayHost: HTMLElement | null = null
    private previousOverlayHostZIndex = ''

    constructor(
        deps: LinkedInPostTagPickerBridgeLogicDeps & {
            initialInputs: LinkedInPostTagPickerBridgeLogicInputs
        },
    ) {
        super({
            deps,
            initialState: { request: null, savingTagId: null },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.connect()
    }

    protected onInputsChange(
        previous: LinkedInPostTagPickerBridgeLogicInputs,
    ): void {
        if (
            previous.events !== this.currentInputs.events ||
            previous.overlayHost !== this.currentInputs.overlayHost
        ) {
            this.connect()
        }
    }

    private connect(): void {
        this.disconnect()
        this.disconnectEvents = this.listen(
            this.currentInputs.events,
            (event) => {
                if (event.type !== 'linkedinPostTagPickerRequested') {
                    return
                }
                this.saveInFlight = false
                this.setRequest({
                    postUrl: event.postUrl,
                    targetElement: event.targetElement,
                    requestKey: this.currentInputs.now(),
                })
                this.setState({
                    savingTagId: null,
                })
            },
        )
        this.updateOverlayHostElevation()
    }

    private updateOverlayHostElevation(): void {
        this.restoreOverlayHost()
        if (this.state.request)
            this.elevateOverlayHost(this.currentInputs.overlayHost)
    }

    disconnect = (): void => {
        this.disconnectEvents?.()
        this.disconnectEvents = null
        this.restoreOverlayHost()
    }

    protected async onCleanup(): Promise<void> {
        this.disconnect()
    }

    close = (): void => {
        this.saveInFlight = false
        this.setRequest(null)
        this.setState({ savingTagId: null })
    }

    selectTag = async (tag: TagEntity): Promise<void> => {
        const request = this.state.request
        if (!request || this.saveInFlight) {
            return
        }

        this.saveInFlight = true
        this.pendingSaves.set(request.targetElement, request)
        this.setState({ savingTagId: tag.id })
        setPillLabel(request.targetElement, 'Saving...')
        const signal = this.signal
        const canUpdatePill = () =>
            request.targetElement.isConnected &&
            request.targetElement.dataset.linkedinPostUrl === request.postUrl &&
            this.pendingSaves.get(request.targetElement) === request
        try {
            await this.deps.api.background.pageInteractions.saveContentEntity({
                data: { url: request.postUrl },
                tag_ids: [tag.id],
                responseMode: 'receipt',
            })
            if (canUpdatePill()) {
                markLinkedInMenuItemAsSaved(
                    request.targetElement,
                    request.postUrl,
                )
                setPillLabel(request.targetElement, 'Tagged')
            }
            if (!signal.aborted && this.state.request === request) {
                this.close()
            }
        } catch (error) {
            if (canUpdatePill()) {
                setPillLabel(request.targetElement, 'Add tags')
            }
            if (!signal.aborted && this.state.request === request) {
                this.saveInFlight = false
                this.setState({ savingTagId: null })
            }
            this.currentInputs.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message:
                    'Error saving LinkedIn post with tag: ' +
                    (error as Error).message,
            })
            this.deps.services.logger.error(
                'Memex: Failed to save LinkedIn post with tag',
                { error },
            )
        } finally {
            if (this.pendingSaves.get(request.targetElement) === request) {
                this.pendingSaves.delete(request.targetElement)
            }
        }
    }

    private setRequest(request: LinkedInPostTagPickerRequest | null): void {
        this.setState({ request })
        if (request) {
            this.elevateOverlayHost(this.currentInputs.overlayHost)
        } else {
            this.restoreOverlayHost()
        }
    }

    private elevateOverlayHost(host: HTMLElement | null): void {
        if (!host || this.elevatedOverlayHost === host) {
            return
        }
        this.restoreOverlayHost()
        this.elevatedOverlayHost = host
        this.previousOverlayHostZIndex = host.style.zIndex
        host.style.zIndex = String(LINKEDIN_TAG_PICKER_OVERLAY_Z_INDEX)
    }

    private restoreOverlayHost(): void {
        if (!this.elevatedOverlayHost) {
            return
        }
        this.elevatedOverlayHost.style.zIndex = this.previousOverlayHostZIndex
        this.elevatedOverlayHost = null
        this.previousOverlayHostZIndex = ''
    }
}

function setPillLabel(targetElement: HTMLElement, label: string): void {
    if (targetElement.isConnected) {
        targetElement.textContent = label
    }
}

function markLinkedInMenuItemAsSaved(
    targetElement: HTMLElement,
    postUrl: string,
): void {
    const menuItem = targetElement.parentElement?.closest<HTMLElement>(
        '[data-linkedin-post-urn]',
    )
    if (menuItem?.dataset.linkedinPostUrl !== postUrl) {
        return
    }
    menuItem.dataset.loadState = 'success'
    menuItem.setAttribute('aria-disabled', 'true')
    const label = targetElement.previousElementSibling
    if (label) {
        label.textContent = 'Saved to Memex'
    }
}
