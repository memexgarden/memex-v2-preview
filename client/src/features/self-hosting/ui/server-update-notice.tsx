import {
    Alert,
    AlertAction,
    AlertDescription,
    AlertTitle,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { useLogic } from '@/features/core/logic/use-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import { ServerUpdateNoticeLogic } from './server-update-notice-logic'

/** Shown in the in-page sidebar while the active server is too old. */
export function ServerUpdateNotice(props: { className?: string }) {
    const { bgModules } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: ServerUpdateNoticeLogic,
        deps: { bgModules },
    })
    if (!state.required) return null
    return (
        <div className={props.className}>
            <Alert variant={'warning'}>
                <AlertTitle>Server update required</AlertTitle>
                <AlertDescription>
                    {state.isAdmin
                        ? 'This extension needs a newer Memex server. Confirm the update on the server settings page.'
                        : state.signedIn
                          ? 'This extension needs a newer Memex server. Ask your instance admin to update the server.'
                          : 'This extension needs a newer Memex server. Sign in with an instance admin account to update it.'}
                </AlertDescription>
                {state.isAdmin ? (
                    <AlertAction>
                        <Button
                            size={'sm'}
                            loading={state.openSettingsState === 'running'}
                            onClick={() => void logic.openSettings()}
                        >
                            Update server…
                        </Button>
                    </AlertAction>
                ) : null}
            </Alert>
            {state.openSettingsError ? (
                <Alert variant={'error'} className={'mt-2'}>
                    <AlertDescription>
                        {state.openSettingsError}
                    </AlertDescription>
                </Alert>
            ) : null}
        </div>
    )
}
