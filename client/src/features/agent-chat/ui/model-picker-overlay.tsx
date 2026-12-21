import { shouldIncludeBottomSystemSafeArea } from '@/features/ui-environment/device-info'
import { OverlayDialog } from '@/features/core/ui/components/overlay-dialog'
import { useFullScreenOverlayContext } from '@/features/global-ui-state/ui/full-screen-overlay'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Alert } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { Input } from '@/features/core/ui/coss/input'
import type { CSSProperties, FC } from 'react'
import type { OpenRouterApiKeyStatus } from '@app/common/features/ai-chat/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { ModelPickerOpenRouterKeyStepLogic } from './model-picker-open-router-key-step-logic'
import { XIcon } from '@/features/icons'
import type { AIChatModelPickerOverlayProps } from './model-controls'

const OPEN_ROUTER_KEY_ACTIVE_TITLE =
    'OpenRouter key active. Model usage is billed by OpenRouter'

interface ModelPickerOpenRouterKeyStepProps {
    openRouterKeyDraft: string
    openRouterKeyStatus: OpenRouterApiKeyStatus | null
    isSavingOpenRouterKey?: boolean
    openRouterKeyMutationResult?: 'saved' | 'removed' | null
    openRouterKeyOptimisticStatus?: OpenRouterApiKeyStatus | null
    availableModelsError: string | null
    onOpenRouterKeyDraftChange: (value: string) => void
    onSaveOpenRouterKey: () => void
    onRemoveOpenRouterKey: () => void
}

const ModelPickerOpenRouterKeyStep: FC<ModelPickerOpenRouterKeyStepProps> = (
    props,
) => {
    const openRouterKeyStatus =
        props.openRouterKeyMutationResult === 'saved'
            ? (props.openRouterKeyOptimisticStatus ?? props.openRouterKeyStatus)
            : props.openRouterKeyStatus
    const hasSavedKey =
        props.openRouterKeyMutationResult !== 'removed' &&
        openRouterKeyStatus?.maskedKey != null
    const hasInvalidSavedKey =
        props.openRouterKeyMutationResult !== 'removed' &&
        openRouterKeyStatus?.valid === false
    const displayedKeyValue = hasSavedKey
        ? (openRouterKeyStatus?.maskedKey ?? '')
        : props.openRouterKeyDraft
    const { logic: keyStepLogic } = useLogic({
        LogicClass: ModelPickerOpenRouterKeyStepLogic,
        deps: {},
        inputs: {
            hasSavedKey,
            onSaveOpenRouterKey: props.onSaveOpenRouterKey,
            onRemoveOpenRouterKey: props.onRemoveOpenRouterKey,
        },
    })
    const { handleKeyDown } = keyStepLogic

    return (
        <div className={'flex flex-col gap-4 pt-1'}>
            <span className={'max-w-140'}>
                Managed models are included with Memex. Add your own key only if
                you want to pay OpenRouter directly. Get one{' '}
                <Button
                    variant="link"
                    render={
                        <a
                            href={'https://openrouter.ai/pricing'}
                            target={'_blank'}
                            rel="noopener noreferrer"
                            aria-label="OpenRouter pricing"
                        />
                    }
                >
                    here
                </Button>
            </span>
            {hasInvalidSavedKey ? (
                <Alert variant={'error'}>
                    {openRouterKeyStatus?.errorMessage ??
                        'Your saved OpenRouter key is invalid.'}
                </Alert>
            ) : null}
            <Input
                value={displayedKeyValue}
                aria-label={'OpenRouter API key'}
                placeholder={'sk-or-v1-...'}
                readOnly={hasSavedKey}
                onChange={(event) =>
                    props.onOpenRouterKeyDraftChange?.(event.target.value)
                }
                onKeyDown={handleKeyDown}
            />
            {props.availableModelsError && (
                <Alert variant={'error'}>{props.availableModelsError}</Alert>
            )}
            {props.openRouterKeyMutationResult === 'removed' ? (
                <Alert variant={'success'}>OpenRouter key deleted.</Alert>
            ) : null}
            <div className={'flex justify-end'}>
                <Button
                    disabled={props.isSavingOpenRouterKey}
                    onClick={
                        hasSavedKey
                            ? props.onRemoveOpenRouterKey
                            : props.onSaveOpenRouterKey
                    }
                    variant="default"
                    size="sm"
                >
                    {hasSavedKey
                        ? props.isSavingOpenRouterKey
                            ? 'Deleting...'
                            : 'Delete key'
                        : props.isSavingOpenRouterKey
                          ? 'Checking...'
                          : 'Save key'}
                </Button>
            </div>
        </div>
    )
}

interface ModelPickerOpenRouterKeyOverlayProps extends ModelPickerOpenRouterKeyStepProps {
    isOpen: boolean
    hasSavedOpenRouterKey: boolean
    modelPickerStyle: CSSProperties
    portalContainer: 'document-body' | 'shadow-root'
    onClose: () => void
}

const ModelPickerOpenRouterKeyOverlay: FC<
    ModelPickerOpenRouterKeyOverlayProps
> = (props) => {
    const dialogOverlay1Context = useFullScreenOverlayContext()
    const dialogOverlay1 = useOverlay({
        kind: 'dialog',
        isOpen: props.isOpen,
        onClose: props.onClose,
        shouldClose: () => false,
        closeOnClickOutside: false,
        closeOnFocusOut: false,
        restoreFocus: true,
        disableOverlayRegistration: true,
        portalToDocumentBody: props.portalContainer === 'document-body',
        portalContainer:
            props.portalContainer === 'document-body'
                ? undefined
                : dialogOverlay1Context.shadowRoot,
        documentSurface: undefined,
        zIndex: undefined,
    })
    if (!props.isOpen) {
        return null
    }

    return (
        <OverlayDialog
            binding={dialogOverlay1}
            aria-label={'Choose AI models'}
            initialFocus
        >
            <div
                className={
                    'flex flex-col gap-3.5 w-full max-w-3xl max-h-150 p-6 max-md:max-h-full max-md:min-h-0 max-md:gap-4 max-md:p-4 max-md:mt-(--memex-model-picker-top-safe-area) max-md:mb-(--memex-model-picker-bottom-safe-area) max-md:box-border'
                }
                style={props.modelPickerStyle}
            >
                <div className={'flex items-center justify-between gap-4'}>
                    <div className={'flex flex-col gap-2'}>
                        <span className={'flex items-center flex-wrap gap-2.5'}>
                            {props.hasSavedOpenRouterKey
                                ? OPEN_ROUTER_KEY_ACTIVE_TITLE
                                : 'Add OpenRouter key'}
                        </span>
                    </div>
                    <div
                        className={
                            'flex items-center justify-end gap-2 flex-wrap'
                        }
                    >
                        <Button
                            aria-label={'Close OpenRouter key manager'}
                            onClick={props.onClose}
                            variant="outline"
                            size="icon-sm"
                        >
                            <XIcon className="shrink-0" />
                        </Button>
                    </div>
                </div>
                <ModelPickerOpenRouterKeyStep {...props} />
            </div>
        </OverlayDialog>
    )
}

/** The OpenRouter key dialog: add, check or delete a personal key. */
export const AIChatModelPickerOverlay: FC<AIChatModelPickerOverlayProps> = (
    props,
) => {
    const context = useUIContext()
    const globalState = useLogicState(context.globalLogic)
    const modelPickerStyle: CSSProperties &
        Record<
            | '--memex-model-picker-top-safe-area'
            | '--memex-model-picker-bottom-safe-area',
            string
        > = {
        '--memex-model-picker-top-safe-area': 'env(safe-area-inset-top, 0px)',
        '--memex-model-picker-bottom-safe-area':
            shouldIncludeBottomSystemSafeArea(globalState.deviceInfo)
                ? 'env(safe-area-inset-bottom, 0px)'
                : '0px',
    }
    const openRouterKeyStatus =
        props.openRouterKeyMutationResult === 'saved'
            ? (props.openRouterKeyOptimisticStatus ?? props.openRouterKeyStatus)
            : props.openRouterKeyStatus
    const hasSavedOpenRouterKey =
        props.openRouterKeyMutationResult !== 'removed' &&
        openRouterKeyStatus?.maskedKey != null

    return (
        <ModelPickerOpenRouterKeyOverlay
            isOpen={props.isOpen}
            modelPickerStyle={modelPickerStyle}
            hasSavedOpenRouterKey={hasSavedOpenRouterKey}
            portalContainer={
                context.shadowRoot == null ? 'document-body' : 'shadow-root'
            }
            openRouterKeyDraft={props.openRouterKeyDraft}
            openRouterKeyStatus={props.openRouterKeyStatus ?? null}
            isSavingOpenRouterKey={props.isSavingOpenRouterKey}
            openRouterKeyMutationResult={props.openRouterKeyMutationResult}
            openRouterKeyOptimisticStatus={props.openRouterKeyOptimisticStatus}
            availableModelsError={props.availableModelsError}
            onOpenRouterKeyDraftChange={props.onOpenRouterKeyDraftChange}
            onSaveOpenRouterKey={props.onSaveOpenRouterKey}
            onRemoveOpenRouterKey={() => props.onRemoveOpenRouterKey?.()}
            onClose={props.onClose}
        />
    )
}
