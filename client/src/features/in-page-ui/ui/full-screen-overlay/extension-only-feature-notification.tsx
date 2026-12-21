import type { FC } from 'react'

import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { useUIContext } from '@/ui-scripts/context-provider'
import { getMemexUrl } from '@/utils/memex-url-utils'

export const ExtensionOnlyFeatureNotification: FC = () => {
    const context = useUIContext()

    return (
        <div
            className={
                'p-8 flex flex-col items-center gap-4 max-w-110 text-center'
            }
        >
            <h2>Extension Feature Only</h2>
            <p>Install the Chrome extension to use Youtube screenshots</p>
            <div className={'flex flex-col w-full gap-2 mt-2'}>
                <ButtonComponent
                    variant="default"
                    onClick={() => {
                        window.open(getMemexUrl('/get-started'), '_blank')
                    }}
                >
                    {'Get started'}
                </ButtonComponent>
                <ButtonComponent
                    variant="secondary"
                    onClick={() => context.globalLogic.hideFullScreenOverlay()}
                >
                    {'Close'}
                </ButtonComponent>
            </div>
        </div>
    )
}
