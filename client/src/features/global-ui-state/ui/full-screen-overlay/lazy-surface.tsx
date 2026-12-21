import {
    Suspense,
    useSyncExternalStore,
    type ComponentType,
    type ReactNode,
} from 'react'
import {
    ErrorBoundary,
    type ErrorFallbackProps,
} from '@/features/core/ui/error-boundary'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import type { ErrorCaptureServiceInterface } from '@/features/core/services/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { CircleXIcon } from '@/features/icons'

function LazySurfaceErrorFallback({ reset }: ErrorFallbackProps) {
    // The wrapper takes any stretch from the host layout, so the alert keeps its own height.
    return (
        <div className="p-2">
            <Alert variant={'error'}>
                <CircleXIcon aria-hidden="true" />
                <AlertDescription>
                    {'This part failed to load.'}
                </AlertDescription>
                <AlertAction>
                    <Button variant={'outline'} onClick={reset}>
                        {'Try again'}
                    </Button>
                </AlertAction>
            </Alert>
        </div>
    )
}

function createSurfaceErrorCapture(
    errorHandling: ReturnType<
        typeof useUIContext
    >['bgModules']['errorHandling'],
): Pick<ErrorCaptureServiceInterface, 'capture' | 'resolve' | 'forgetRetry'> {
    return {
        capture: async (report) => {
            const details = report.details as
                | { message?: string; stack?: string | null }
                | undefined
            const error = new Error(details?.message ?? report.title)
            if (details?.stack) {
                error.stack = details.stack
            }
            errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Failed to load or render a lazy surface',
                    errorClass: 'red',
                },
            })
        },
        resolve: async () => {},
        forgetRetry: async () => {},
    }
}

type SurfaceLoad<Props> =
    | { status: 'idle' }
    | { status: 'loading'; promise: Promise<void> }
    | { status: 'loaded'; Component: ComponentType<Props> }
    | { status: 'failed'; error: unknown }

/**
 * A local boundary keeps the host and its other surfaces visible during the
 * first load, and when the surface's code fails to load or render.
 *
 * While the code loads, the slot renders the supplied fallback or nothing.
 * A store update shows the surface once the import resolves. React holds a
 * suspended boundary's reveal for up to 300 ms after any fallback (FALLBACK_THROTTLE_MS
 * in react-dom), even when the module was already loaded; a plain update is
 * not throttled. Once loaded, the surface renders on its first render.
 * `preload()` loads the code ahead of the first open.
 */
export function lazySurface<Props extends object>(
    load: () => Promise<ComponentType<Props>>,
    options?: { fallback?: ReactNode },
) {
    let current: SurfaceLoad<Props> = { status: 'idle' }
    const listeners = new Set<() => void>()
    const settle = (next: SurfaceLoad<Props>) => {
        current = next
        for (const listener of listeners) listener()
    }
    const preload = (): Promise<void> => {
        if (current.status === 'loading') return current.promise
        if (current.status !== 'idle') return Promise.resolve()
        const promise = load().then(
            (Component) => settle({ status: 'loaded', Component }),
            // The surface throws it on render, so its boundary captures and shows it.
            (error: unknown) => settle({ status: 'failed', error }),
        )
        current = { status: 'loading', promise }
        return promise
    }
    // "Try again" retries a failed import or renders the loaded component again.
    const recreateSurface = async () => {
        if (current.status === 'failed') settle({ status: 'idle' })
    }
    const subscribe = (listener: () => void) => {
        listeners.add(listener)
        return () => {
            listeners.delete(listener)
        }
    }
    const readLoad = () => current
    function SurfaceSlot(props: Props) {
        // Starts the load on the first render, like React.lazy; a no-op later.
        void preload()
        const surfaceLoad = useSyncExternalStore(subscribe, readLoad, readLoad)
        if (surfaceLoad.status === 'failed') throw surfaceLoad.error
        if (surfaceLoad.status !== 'loaded') return options?.fallback ?? null
        const Surface = surfaceLoad.Component
        return <Surface {...props} />
    }
    function LazySurface(props: Props) {
        const { errorHandling } = useUIContext().bgModules
        return (
            <ErrorBoundary
                Fallback={LazySurfaceErrorFallback}
                beforeReset={recreateSurface}
                errorKey={'render:lazy-surface'}
                capture={createSurfaceErrorCapture(errorHandling)}
            >
                {/* For a surface that suspends inside itself. */}
                <Suspense fallback={null}>
                    <SurfaceSlot {...props} />
                </Suspense>
            </ErrorBoundary>
        )
    }
    return Object.assign(LazySurface, { preload })
}
