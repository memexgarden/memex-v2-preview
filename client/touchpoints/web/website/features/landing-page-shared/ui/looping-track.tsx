import { useEffect, useRef, type FC, type PropsWithChildren } from 'react'

/**
 * Moves its content in an endless linear loop from `from` to `to`, for
 * marquees whose content is rendered twice. Skipped when the user prefers
 * reduced motion.
 */
export const LoopingTrack: FC<
    PropsWithChildren<{
        axis: 'x' | 'y'
        from: string
        to: string
        durationS: number
        paused?: boolean
        className?: string
    }>
> = ({ axis, from, to, durationS, paused = false, className, children }) => {
    const trackRef = useRef<HTMLDivElement | null>(null)
    const animationRef = useRef<Animation | null>(null)

    // Effect: cancels any active Web Animations API loop on geometry change or unmount.
    useEffect(() => {
        return () => {
            animationRef.current?.cancel()
            animationRef.current = null
        }
    }, [axis, from, to, durationS])

    // Effect: Web Animations API loop on the track element, started on first active view and paused offscreen.
    useEffect(() => {
        const track = trackRef.current
        if (
            !track ||
            typeof track.animate !== 'function' ||
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        ) {
            return
        }

        if (paused) {
            animationRef.current?.pause()
            return
        }

        if (animationRef.current) {
            animationRef.current.play()
            return
        }

        const translate = axis === 'x' ? 'translateX' : 'translateY'
        animationRef.current = track.animate(
            [
                { transform: `${translate}(${from})` },
                { transform: `${translate}(${to})` },
            ],
            {
                duration: durationS * 1000,
                easing: 'linear',
                iterations: Infinity,
            },
        )
    }, [axis, from, to, durationS, paused])

    return (
        <div
            ref={trackRef}
            className={className}
            style={{
                transform: `${axis === 'x' ? 'translateX' : 'translateY'}(${from})`,
            }}
        >
            {children}
        </div>
    )
}
