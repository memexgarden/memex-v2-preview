import { useLogicState } from '@/features/core/logic/use-logic-state'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import {
    Dialog,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogPanel,
    DialogPopup,
    DialogTitle,
    useResponsiveDialog,
} from '@/features/core/ui/components/responsive-dialog'
import {
    Field,
    FieldDescription,
    FieldError,
    FieldLabel,
} from '@/features/core/ui/coss/field'
import { Form } from '@/features/core/ui/coss/form'
import { Input } from '@/features/core/ui/coss/input'
import { RadioGroup } from '@/features/core/ui/coss/radio-group'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { ExternalLinkIcon } from '@/features/icons'
import { ChoiceRow } from '../choice-row'
import { MemexGardenFrame } from '../memex-account/frame'
import {
    formatItems,
    getAiSearchSetupCopy,
    getMemexCreditsChoiceDescription,
    showsPricesError,
} from './copy'
import type { AiSearchPayment, AiSearchSetupLogic } from './logic'

function ExternalButton({
    href,
    label,
    variant,
}: {
    href: string
    label: string
    variant?: 'outline'
}) {
    return (
        <Button
            variant={variant}
            render={
                <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={label}
                />
            }
        >
            {label}
            <ExternalLinkIcon aria-hidden="true" />
        </Button>
    )
}

export function AiSearchSetupDialog({ logic }: { logic: AiSearchSetupLogic }) {
    const state = useLogicState(logic)
    const frame = useLogicState(logic.plugins.frame)
    const { step, saving, unindexedItems } = state
    const error = step === 'memex-garden' ? frame.error : state.error
    const dialog = useResponsiveDialog({
        isOpen: state.open,
        onClose: logic.close,
    })
    const { title, description } = getAiSearchSetupCopy(state)
    const busy = (step === 'loading' && !error) || step === 'restarting'
    const pricesError = showsPricesError(state)

    return (
        <Dialog {...dialog.rootProps}>
            <DialogPopup
                {...dialog.popupProps}
                render={
                    <Form
                        errors={
                            step === 'key' && state.apiKeyError
                                ? { apiKey: state.apiKeyError }
                                : undefined
                        }
                        onSubmit={logic.submit}
                    />
                }
            >
                <DialogHeader
                    className={
                        step === 'memex-garden' && !error
                            ? 'sr-only'
                            : undefined
                    }
                >
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                {(error ||
                    busy ||
                    pricesError ||
                    step === 'choose' ||
                    step === 'key') && (
                    <DialogPanel>
                        <div className="flex flex-col gap-4">
                            {error && (
                                <Alert variant="error">
                                    <AlertDescription>{error}</AlertDescription>
                                </Alert>
                            )}
                            {pricesError && (
                                <Alert variant="error">
                                    <AlertDescription>
                                        {state.pricesError}
                                    </AlertDescription>
                                    <AlertAction>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            onClick={() =>
                                                void logic.retryPrices()
                                            }
                                        >
                                            Retry
                                        </Button>
                                    </AlertAction>
                                </Alert>
                            )}
                            {busy && <Spinner aria-label={title} />}
                            {step === 'choose' && (
                                <RadioGroup
                                    aria-label="How to pay for AI search"
                                    value={state.payment}
                                    disabled={saving}
                                    onValueChange={(value: AiSearchPayment) =>
                                        logic.setPayment(value)
                                    }
                                >
                                    <ChoiceRow
                                        value="memex-credits"
                                        title="Memex credits"
                                        description={getMemexCreditsChoiceDescription(
                                            state,
                                        )}
                                    />
                                    <ChoiceRow
                                        value="openrouter-key"
                                        title="Your OpenRouter key"
                                        description="OpenRouter bills you directly for all AI work."
                                    />
                                </RadioGroup>
                            )}
                            {step === 'key' && (
                                <Field name="apiKey">
                                    <FieldLabel>OpenRouter API key</FieldLabel>
                                    <Input
                                        required
                                        type="password"
                                        autoComplete="off"
                                        disabled={saving}
                                        value={state.apiKey}
                                        onChange={(event) =>
                                            logic.setApiKey(
                                                event.currentTarget.value,
                                            )
                                        }
                                    />
                                    <FieldDescription>
                                        Memex checks the key with OpenRouter
                                        before it saves it.
                                    </FieldDescription>
                                    <FieldError />
                                </Field>
                            )}
                        </div>
                    </DialogPanel>
                )}
                {step === 'memex-garden' && (
                    <MemexGardenFrame
                        state={frame}
                        title={title}
                        hidden={!!error}
                    />
                )}
                {(step !== 'memex-garden' || error) && (
                    <DialogFooter>
                        {step === 'loading' && error && (
                            <Button
                                type="button"
                                onClick={() => void logic.load()}
                            >
                                Try again
                            </Button>
                        )}
                        {step === 'choose' && (
                            <Button type="submit" loading={saving}>
                                Continue
                            </Button>
                        )}
                        {(step === 'key' || step === 'managed') && (
                            <Button
                                type="button"
                                variant="ghost"
                                disabled={saving}
                                onClick={logic.back}
                            >
                                Back
                            </Button>
                        )}
                        {step === 'key' && (
                            <>
                                <ExternalButton
                                    variant="outline"
                                    href="https://openrouter.ai/settings/keys"
                                    label="Get a key"
                                />
                                <Button
                                    type="submit"
                                    loading={saving}
                                    disabled={!state.apiKey.trim()}
                                >
                                    Save key
                                </Button>
                            </>
                        )}
                        {step === 'memex-garden' && (
                            <Button
                                type="button"
                                onClick={() => void logic.plugins.frame.leave()}
                            >
                                Try again
                            </Button>
                        )}
                        {step === 'backfill' && (
                            <>
                                {unindexedItems > 0 && (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        disabled={saving}
                                        onClick={logic.finishWithoutBackfill}
                                    >
                                        Only new items
                                    </Button>
                                )}
                                <Button type="submit" loading={saving}>
                                    {unindexedItems > 0
                                        ? `Index ${formatItems(unindexedItems)}`
                                        : 'Restart Memex'}
                                </Button>
                            </>
                        )}
                        {step === 'open-instance' && (
                            <ExternalButton
                                href={logic.instanceUrl}
                                label="Open Memex"
                            />
                        )}
                        {(busy ||
                            step === 'ask-admin' ||
                            step === 'managed' ||
                            step === 'ready') && (
                            <Button
                                type="button"
                                variant={
                                    step === 'ready' ? 'default' : 'outline'
                                }
                                onClick={logic.close}
                            >
                                {step === 'ready' ? 'Done' : 'Close'}
                            </Button>
                        )}
                    </DialogFooter>
                )}
            </DialogPopup>
        </Dialog>
    )
}
