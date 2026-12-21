import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'
export function FullPageLoadingFallback(props: {
    visible?: boolean
    className?: string
    label?: string
}) {
    return (
        <div
            aria-hidden={props.visible === false}
            data-testid={'full-page-loading'}
            data-visible={props.visible === false ? 'false' : 'true'}
            className={cn(
                'fixed inset-0 flex flex-col justify-center items-center gap-4 w-screen h-screen bg-background z-1000',
                props.visible !== false
                    ? 'opacity-100 pointer-events-auto'
                    : 'opacity-0 pointer-events-none',
                props.className,
            )}
        >
            <>
                <Spinner role={'status'} aria-label={'Loading'} />
                {props.label ? (
                    <span className={cn('', undefined)}>
                        <>{props.label}</>
                    </span>
                ) : null}
            </>
        </div>
    )
}
