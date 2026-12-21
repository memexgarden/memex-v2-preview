import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import {
    Card,
    CardFrame,
    CardFrameHeader,
    CardFrameTitle,
} from '@/features/core/ui/coss/card'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { SettingsPageProps } from './types'
import { Input } from '@/features/core/ui/coss/input'
import { Button } from '@/features/core/ui/coss/button'
import { ConfirmationDialogView } from '@/features/core/ui/components/confirmation-dialog'
export function AccountPage({
    context,
    logic,
    state,
    viewLogic,
}: SettingsPageProps) {
    const { setDeleteAccountButtonElement } = viewLogic
    const { focusDeleteAccountConfirmationInput } = logic
    return (
        <>
            <CardFrame
                render={<section />}
                id="settings-delete-account"
                tabIndex={-1}
                aria-label={'My Account'}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {'My Account'}
                    </CardFrameTitle>
                </CardFrameHeader>
                <Card>
                    <Field
                        className={
                            '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                        }
                        data-slot={'setting-row'}
                    >
                        <div className="flex w-full flex-wrap items-center justify-between gap-4">
                            <div className="min-w-0 flex-1">
                                <h3 className="text-sm font-medium">
                                    {'Delete account'}
                                </h3>
                                <div className="text-sm text-muted-foreground">
                                    {"This action can't be undone"}
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                {
                                    <Button
                                        onClick={() => {
                                            logic.showDeleteAccountConfirmation()
                                        }}
                                        ref={setDeleteAccountButtonElement}
                                        variant={'destructive'}
                                        size={'sm'}
                                    >
                                        {'Delete account'}
                                    </Button>
                                }
                            </div>
                        </div>
                    </Field>
                </Card>
            </CardFrame>
            <ConfirmationDialogView
                open={state.showDeleteAccountConfirmation}
                title="Delete Account & Extension"
                description="This action is permanent and cannot be undone. All your data will be permanently deleted."
                confirmLabel="Delete Account"
                pending={state.deleteAccountState === 'running'}
                pendingLabel="Deleting..."
                confirmDisabled={
                    state.deleteAccountConfirmationText !== 'Delete'
                }
                onConfirm={() => void logic.confirmDeleteAccount()}
                onCancel={logic.hideDeleteAccountConfirmation}
                shadowRoot={context.shadowRoot}
                documentSurface={context.shadowRoot ? 'injected' : 'owned'}
                zIndex={2147483647}
            >
                <Field>
                    <FieldLabel>
                        <span>
                            Type <strong>Delete</strong> to confirm:
                        </span>
                    </FieldLabel>
                    <Input
                        ref={focusDeleteAccountConfirmationInput}
                        type="text"
                        value={state.deleteAccountConfirmationText}
                        placeholder="Type 'Delete' to confirm"
                        disabled={state.deleteAccountState === 'running'}
                        onChange={(event) =>
                            logic.setDeleteAccountConfirmationText(
                                event.target.value,
                            )
                        }
                        onKeyDown={logic.handleDeleteAccountConfirmationKeyDown}
                    />
                </Field>
                {state.deleteAccountError && (
                    <Alert variant="error">
                        <AlertDescription>
                            {state.deleteAccountError}
                        </AlertDescription>
                    </Alert>
                )}
            </ConfirmationDialogView>
        </>
    )
}
