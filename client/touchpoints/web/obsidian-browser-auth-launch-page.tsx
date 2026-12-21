import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { FC } from 'react'
import Icon from '@/features/icons/icon'
import { OBSIDIAN_SIDEBAR_BRIDGE_VERSION } from '@/features/obsidian/sidebar-iframe-bridge'

export const ObsidianBrowserAuthLaunchPage: FC = () => (
    <div
        className={cn(
            '',
            'relative flex min-h-screen h-full w-full items-center justify-center overflow-hidden p-6',
        )}
    >
        <div
            className={cn(
                '',
                'relative z-10 flex w-full max-w-sm flex-col items-center justify-center gap-4',
            )}
        >
            <div
                aria-hidden={'true'}
                className={cn('', 'flex items-center justify-center')}
            >
                <Icon icon={'memexLogo'} originalImage={true} size={'56px'} />
            </div>
            <h2
                className={cn(
                    'text-xl font-semibold',
                    'm-0 text-lg font-semibold',
                )}
            >
                Login to Memex
            </h2>
            <p className={cn('', 'm-0 max-w-80 text-sm text-muted-foreground')}>
                Continue in your browser to connect Memex to this Obsidian
                sidebar.
            </p>
            <Button
                variant={'default'}
                size={'default'}
                type={'button'}
                onClick={() => {
                    // The plugin opens the login, so it can recognise the
                    // callback as the sign-in it started.
                    window.parent.postMessage(
                        {
                            type: 'memex:iframe:request-auth',
                            bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
                        },
                        '*',
                    )
                }}
                className={cn('', 'w-full')}
            >
                {'Continue in Browser'}
            </Button>
        </div>
    </div>
)
