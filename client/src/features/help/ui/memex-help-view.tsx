import { Button } from '@/features/core/ui/coss/button'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ContextualActionHeader } from '@/features/contextual-actions/ui'
import type { MemexMenuOverlayLogic } from './memex-menu-overlay-logic'
import { ExternalLinkIcon } from '@/features/icons'

/** The help or feedback board of the account menu, loaded when it is opened. */
export function MemexHelpView(props: {
    logic: MemexMenuOverlayLogic
    isHelpLoading: boolean
    title: string
    url: string
    width: string
    height: string
    /** In the mobile sheet: fills the whole sheet instead of taking the given size. */
    fillSheet?: boolean
}) {
    const { logic } = props
    return (
        <div
            className={cn(
                'flex flex-col min-h-0 overflow-hidden',
                props.fillSheet ? 'absolute inset-0' : 'max-w-full',
            )}
            style={
                props.fillSheet
                    ? undefined
                    : { width: props.width, height: props.height }
            }
        >
            <ContextualActionHeader
                className={'bg-transparent'}
                title={
                    <span className={'text-lg font-medium'}>{props.title}</span>
                }
                onBack={logic.showMenu}
                rightAction={
                    <Button
                        type={'button'}
                        variant={'outline'}
                        size={'icon-sm'}
                        aria-label={`Open ${props.title} in a new tab`}
                        onClick={() => {
                            logic.openHelpFullscreen(props.url)
                        }}
                    >
                        <ExternalLinkIcon className="shrink-0" />
                    </Button>
                }
            />
            <div
                className={
                    'relative flex flex-1 min-h-0 overflow-auto touch-auto overscroll-contain'
                }
            >
                {props.isHelpLoading && (
                    <div
                        data-testid={'help-loading-overlay'}
                        className={
                            'absolute inset-0 z-1 flex flex-col items-center justify-center gap-3'
                        }
                    >
                        <Spinner role={'status'} aria-label={'Loading'} />
                    </div>
                )}
                {/* oxlint-disable-next-line react/iframe-missing-sandbox -- the cross-origin Featurebase page needs allow-scripts together with allow-same-origin, which the rule does not accept */}
                <iframe
                    src={props.url}
                    title={props.title}
                    referrerPolicy={'no-referrer-when-downgrade'}
                    onLoad={logic.markHelpLoaded}
                    data-testid={'help-iframe'}
                    className={'flex-1 w-full h-full min-h-0 bg-background'}
                />
            </div>
        </div>
    )
}
