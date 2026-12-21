import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Alert } from '@/features/core/ui/coss/alert'
import { AlertDescription } from '@/features/core/ui/coss/alert'

import { useLogic } from '@/features/core/logic/use-logic'
import { useFrontendApp } from '@/features/core/ui/frontend-app-context'
import type { AuthBackgroundRemoteInterface } from '@/features/auth/background/types'
import { MigrationStatusBannerLogic } from './migration-status-banner-logic'
import { CheckIcon, CircleAlertIcon, InfoIcon } from '@/features/icons'

export function MigrationStatusBanner({
    auth,
    onVisibilityChange,
}: {
    auth: AuthBackgroundRemoteInterface
    onVisibilityChange: (visible: boolean) => void
}) {
    const { migrationSupportUrl: supportUrl } = useFrontendApp()
    const { logic, state } = useLogic({
        LogicClass: MigrationStatusBannerLogic,
        deps: { auth },
        inputs: { onVisibilityChange },
    })
    const migration = state.status
    if (!migration) {
        return null
    }

    const isCompleted = migration.status === 'completed'
    const isFailed = migration.status === 'failed'

    return (
        <Alert
            role="status"
            className={cn(
                'absolute z-100 inset-x-0 top-0 flex items-center justify-between min-h-16 sm:min-h-12 sm:justify-center',
                undefined,
            )}
            variant={isFailed ? 'warning' : isCompleted ? 'success' : 'info'}
        >
            <AlertDescription
                className={cn('inline-flex min-w-0 items-center', undefined)}
            >
                {isFailed ? (
                    <CircleAlertIcon size="18px" className="shrink-0" />
                ) : isCompleted ? (
                    <CheckIcon size="18px" className="shrink-0" />
                ) : (
                    <InfoIcon size="18px" className="shrink-0" />
                )}
                <span>
                    {isFailed
                        ? `We couldn’t finish your V1 migration. Reference ${migration.supportReference}.`
                        : isCompleted
                          ? 'Your V1 migration is finished.'
                          : 'Your V1 migration is running.'}
                </span>
            </AlertDescription>
            {isCompleted ? (
                <Button
                    onClick={() => void logic.dismiss()}
                    variant={'outline'}
                    size={'sm'}
                    loading={state.dismissState === 'running'}
                >
                    {'Dismiss'}
                </Button>
            ) : isFailed && supportUrl ? (
                <Button
                    onClick={() =>
                        window.open(supportUrl, '_blank', 'noopener,noreferrer')
                    }
                    variant={'outline'}
                    size={'sm'}
                >
                    {'Contact support'}
                </Button>
            ) : null}
        </Alert>
    )
}
