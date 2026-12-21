import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { CardFrameFooter } from '@/features/core/ui/coss/card'
import { Field, FieldError, FieldLabel } from '@/features/core/ui/coss/field'
import { Form } from '@/features/core/ui/coss/form'
import { Input } from '@/features/core/ui/coss/input'
import { useLogic } from '@/features/core/logic/use-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { MobileInstanceSelectionLogic } from './mobile-instance-selection-logic'

/**
 * Footer of the auth card inside the mobile shell: connects a self-hosted
 * instance, or returns to the shell's default deployment. Renders nothing
 * where the shell cannot switch instances.
 */
export function MobileInstanceSelection(props: {
    bgModules: Pick<ExtUIContextType['bgModules'], 'errorHandling'>
}) {
    const { services } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: MobileInstanceSelectionLogic,
        deps: {
            bgModules: props.bgModules,
            mobileInstanceBridge: services.mobileInstanceBridge,
        },
    })
    const { focusOriginInput } = logic
    if (!state.offer) return null
    const isPending = state.pendingRequestId !== null

    if (state.offer.kind === 'default') {
        return (
            <CardFrameFooter>
                <div className="flex flex-col gap-2">
                    <Button
                        onClick={logic.returnToDefault}
                        loading={isPending}
                        variant="ghost"
                        size="sm"
                        className="w-full"
                    >
                        {state.offer.label}
                    </Button>
                    {state.error && (
                        <Alert role="alert" aria-live="polite" variant="error">
                            <AlertDescription>{state.error}</AlertDescription>
                        </Alert>
                    )}
                </div>
            </CardFrameFooter>
        )
    }

    return (
        <CardFrameFooter>
            {state.isFormOpen ? (
                <Form
                    errors={state.error ? { origin: state.error } : undefined}
                    onSubmit={logic.submitForm}
                    className="flex w-full flex-col gap-4"
                >
                    <Field name="origin">
                        <FieldLabel>Self-hosted instance</FieldLabel>
                        <Input
                            ref={focusOriginInput}
                            type="text"
                            inputMode="url"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            placeholder="memex.example.com"
                            value={state.originInput}
                            onChange={(event) =>
                                logic.setOriginInput(event.target.value)
                            }
                        />
                        <FieldError />
                    </Field>
                    <div className="flex gap-2">
                        <Button
                            type="button"
                            onClick={logic.closeForm}
                            variant="outline"
                            className="flex-1"
                        >
                            Close
                        </Button>
                        <Button
                            type="submit"
                            loading={isPending}
                            disabled={state.originInput.trim().length === 0}
                            className="flex-1"
                        >
                            Connect
                        </Button>
                    </div>
                </Form>
            ) : (
                <Button
                    onClick={logic.openForm}
                    variant="ghost"
                    size="sm"
                    className="w-full"
                >
                    Connect self-hosted instance
                </Button>
            )}
        </CardFrameFooter>
    )
}
