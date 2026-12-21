import { Badge } from '@/features/core/ui/coss/badge'

import type { FC } from 'react'

import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { Spinner as LoadingIndicator } from '@/features/core/ui/coss/spinner'
import { formatCredits } from '@app/common/features/entitlements/utils/usage-balance'

interface UpgradeStatusOverlayProps {
    mode?: 'syncing' | 'success' | 'error'
    usageBalanceMicrosTotal?: number
    message?: string
    onClose?: () => void
}

export const UpgradeStatusOverlay: FC<UpgradeStatusOverlayProps> = ({
    mode = 'syncing',
    usageBalanceMicrosTotal,
    message,
    onClose,
}) => {
    if (mode === 'success') {
        return (
            <div
                className={
                    'p-8 w-105 max-w-full flex flex-col items-center gap-4 text-center'
                }
            >
                <Badge>Upgrade confirmed</Badge>
                <h2>Your credits are ready</h2>
                <p>
                    You now have {formatCredits(usageBalanceMicrosTotal ?? 0)}{' '}
                    credits available.
                </p>
                <div className={'w-full mt-2'}>
                    <ButtonComponent onClick={onClose ?? (() => undefined)}>
                        {'Close'}
                    </ButtonComponent>
                </div>
            </div>
        )
    }

    if (mode === 'error') {
        return (
            <div
                className={
                    'p-8 w-105 max-w-full flex flex-col items-center gap-4 text-center'
                }
            >
                <Badge>Upgrade incomplete</Badge>
                <h2>We could not confirm your new balance yet</h2>
                <p>
                    {message ??
                        'Your purchase may still complete shortly. Close this dialog and check again in a moment.'}
                </p>
                <div className={'w-full mt-2'}>
                    <ButtonComponent onClick={onClose ?? (() => undefined)}>
                        {'Close'}
                    </ButtonComponent>
                </div>
            </div>
        )
    }

    return (
        <div
            className={
                'p-8 w-105 max-w-full flex flex-col items-center gap-4 text-center'
            }
        >
            <LoadingIndicator />
            <h2>Finalizing your upgrade</h2>
            <p>
                Waiting for your new credits to sync before confirming the
                purchase.
            </p>
        </div>
    )
}
