import { Spinner } from '@/features/core/ui/coss/spinner'
import type { MemexGardenFrameState } from './frame-plugin'

/** `hidden` keeps the frame's sign-in while an error replaces it. */
export function MemexGardenFrame({
    state,
    title,
    hidden,
}: {
    state: MemexGardenFrameState
    title: string
    hidden: boolean
}) {
    return (
        <>
            {state.frameHeight === 0 && !hidden && (
                <div className="flex justify-center p-6">
                    <Spinner aria-label={title} />
                </div>
            )}
            {/* oxlint-disable-next-line react/iframe-missing-sandbox -- memex.garden needs its own storage for the sign-in, and opens windows for Google and Stripe */}
            <iframe
                key={state.frameUrl}
                title={title}
                src={state.frameUrl}
                height={state.frameHeight}
                hidden={hidden}
                className="min-h-0 w-full rounded-2xl"
            />
        </>
    )
}
