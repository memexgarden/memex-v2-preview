import { useUIContext } from '@/ui-scripts/context-provider'
import { Checkbox } from '@/features/core/ui/coss/checkbox'
import { Button } from '@/features/core/ui/coss/button'
import { Alert } from '@/features/core/ui/coss/alert'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useLogic } from '@/features/core/logic/use-logic'
import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import {
    useOverlay,
    OverlayEnvironment,
} from '@/features/core/ui/components/overlay'

import { getMemexWebRuntimeConfig } from '@/setup/api-url'
import { SelfHostingUpdateOverlayLogic } from './self-hosting-update-overlay-logic'
export interface SelfHostingUpdateOverlayProps {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
}
export function SelfHostingUpdateOverlay(props: SelfHostingUpdateOverlayProps) {
    const { services } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: SelfHostingUpdateOverlayLogic,
        deps: {
            logger: services.logger,
            adminUpdate: services.adminUpdate,
        },
        inputs: {
            auth: props.auth,
            runtime: getMemexWebRuntimeConfig(),
        },
    })
    const overlay = useOverlay({
        kind: 'dialog',
        isOpen: state.visible && state.release != null,
        documentSurface: 'owned',
        shouldClose: () => false,
    })
    const release = state.release
    return (
        <OverlayEnvironment overlay={overlay}>
            <Dialog {...overlay.rootProps} {...overlay.modalProps}>
                <DialogPopup
                    portalProps={overlay.portalProps}
                    {...overlay.popupProps}
                    {...overlay.focusProps}
                    aria-label="Server update available"
                    showCloseButton={false}
                >
                    {release ? (
                        <div
                            className={
                                'flex w-full min-h-full p-6 md:max-w-xl md:min-h-90 md:p-8 flex-col justify-center'
                            }
                        >
                            <>
                                <span className={'text-sm'}>
                                    Server update available
                                </span>
                                <h1 className={'text-sm'}>
                                    Memex {release.version} is ready
                                </h1>
                                <p
                                    className={cn(
                                        'text-sm',
                                        'text-muted-foreground',
                                    )}
                                >
                                    Your instance is running{' '}
                                    {state.installedVersion ??
                                        'an older version'}
                                    . Update now for the latest improvements, or
                                    continue with the currently installed
                                    version.
                                </p>
                                <p
                                    className={cn(
                                        'text-sm',
                                        'text-muted-foreground',
                                    )}
                                >
                                    Released{' '}
                                    {new Intl.DateTimeFormat(undefined, {
                                        dateStyle: 'medium',
                                    }).format(new Date(release.publishedAt))}
                                    {' · '}
                                    <Button
                                        variant="link"
                                        render={
                                            <a
                                                href={release.releaseNotesUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                aria-label="See what’s new"
                                            />
                                        }
                                    >
                                        See what’s new
                                    </Button>
                                </p>
                                {state.updateError || state.continueError ? (
                                    <Alert role={'alert'} variant={'error'}>
                                        {state.updateError ||
                                            state.continueError}
                                    </Alert>
                                ) : null}
                                {
                                    <div
                                        className={
                                            'grid grid-cols-1 sm:grid-cols-2 gap-3 mt-8'
                                        }
                                    >
                                        <>
                                            {
                                                <div className={'min-w-0'}>
                                                    <>
                                                        <Button
                                                            onClick={() =>
                                                                void logic.updateNow()
                                                            }
                                                            variant={'default'}
                                                            size={'lg'}
                                                            loading={
                                                                state.updateState ===
                                                                'running'
                                                            }
                                                            disabled={
                                                                state.updateState ===
                                                                    'running' ||
                                                                state.continueState ===
                                                                    'running'
                                                            }
                                                        >
                                                            {'Update now'}
                                                        </Button>
                                                    </>
                                                </div>
                                            }
                                            {
                                                <div className={'min-w-0'}>
                                                    <>
                                                        <Button
                                                            onClick={() =>
                                                                void logic.continueWithout()
                                                            }
                                                            variant={'outline'}
                                                            size={'lg'}
                                                            loading={
                                                                state.continueState ===
                                                                'running'
                                                            }
                                                            disabled={
                                                                state.updateState ===
                                                                    'running' ||
                                                                state.continueState ===
                                                                    'running'
                                                            }
                                                        >
                                                            {'Continue without'}
                                                        </Button>
                                                    </>
                                                </div>
                                            }
                                        </>
                                    </div>
                                }
                                {
                                    <div className={'flex justify-center mt-4'}>
                                        <>
                                            <label
                                                className={
                                                    'flex items-center gap-2'
                                                }
                                            >
                                                <Checkbox
                                                    checked={state.autoUpdates}
                                                    disabled={
                                                        state.updateState ===
                                                            'running' ||
                                                        state.continueState ===
                                                            'running'
                                                    }
                                                    onCheckedChange={
                                                        logic.setAutoUpdates
                                                    }
                                                />
                                                {'Auto updates'}
                                            </label>
                                        </>
                                    </div>
                                }
                            </>
                        </div>
                    ) : null}
                </DialogPopup>
            </Dialog>
        </OverlayEnvironment>
    )
}
