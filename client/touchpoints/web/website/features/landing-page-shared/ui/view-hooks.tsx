import { useEffect, type RefObject } from 'react'

import { useLogic } from '@/features/core/logic/use-logic'
import { InViewLogic } from './in-view-logic'
import { ScrollLogic } from './scroll-logic'

type UseInViewOptions = {
    root?: RefObject<Element | null> | Element | Document | null
    margin?: string
    amount?: 'some' | 'all' | number
    once?: boolean
    initial?: boolean
}

function resolveElementRef(
    value?: RefObject<Element | null> | Element | Document | null,
): Element | Document | null {
    if (!value) {
        return null
    }

    return 'current' in value ? value.current : value
}

export function useInView(
    ref: RefObject<Element | null>,
    options: UseInViewOptions = {},
): boolean {
    const logicInputs = {
        initial: Boolean(options.initial),
    }
    const { logic, state } = useLogic({
        LogicClass: InViewLogic,
        deps: {},
        initialInputs: logicInputs,
    })

    // Effect: IntersectionObserver that keeps the in-view flag in step with the element's visibility.
    useEffect(() => {
        const element = ref.current
        if (!element || typeof IntersectionObserver === 'undefined') {
            return
        }

        const threshold =
            options.amount === 'all'
                ? 1
                : typeof options.amount === 'number'
                  ? options.amount
                  : 0
        const root = resolveElementRef(options.root)
        const observer = new IntersectionObserver(
            ([entry]) => {
                const nextIsInView = entry?.isIntersecting === true
                logic.setInView(nextIsInView)

                if (nextIsInView && options.once) {
                    observer.disconnect()
                }
            },
            {
                root:
                    root instanceof Document
                        ? root.documentElement
                        : (root ?? null),
                rootMargin: options.margin,
                threshold,
            },
        )

        observer.observe(element)

        return () => observer.disconnect()
    }, [options.amount, options.margin, options.once, options.root, ref, logic])

    return state.isInView
}

type UseScrollOptions = {
    container?: RefObject<Element | null>
    target?: RefObject<Element | null>
}

function getScrollProgress(options: UseScrollOptions): number {
    const container = options.container?.current
    const target = options.target?.current

    if (target) {
        const rect = target.getBoundingClientRect()
        const viewportHeight =
            container?.clientHeight ?? window.innerHeight ?? 1
        const total = rect.height + viewportHeight

        return Math.min(
            1,
            Math.max(0, (viewportHeight - rect.top) / Math.max(total, 1)),
        )
    }

    const scrollTop =
        container?.scrollTop ??
        window.scrollY ??
        document.documentElement.scrollTop ??
        0
    const scrollHeight =
        container?.scrollHeight ?? document.documentElement.scrollHeight
    const clientHeight =
        container?.clientHeight ??
        window.innerHeight ??
        document.documentElement.clientHeight

    return Math.min(
        1,
        Math.max(0, scrollTop / Math.max(scrollHeight - clientHeight, 1)),
    )
}

export function useScroll(options: UseScrollOptions = {}) {
    const scrollContainer = options.container
    const scrollTarget = options.target
    const logicInputs = {
        // Refs are empty on the first render, so it starts from the page scroll.
        initialProgress:
            typeof window === 'undefined' ? 0 : getScrollProgress({}),
    }
    const { logic, state } = useLogic({
        LogicClass: ScrollLogic,
        deps: {},
        initialInputs: logicInputs,
    })

    // Effect: scroll and window "resize" listeners that keep the scroll progress in step with the page.
    useEffect(() => {
        if (typeof window === 'undefined') {
            return
        }

        let animationFrameId = 0
        const updateScrollProgress = () => {
            window.cancelAnimationFrame(animationFrameId)
            animationFrameId = window.requestAnimationFrame(() => {
                logic.setScrollYProgress(
                    getScrollProgress({
                        container: scrollContainer,
                        target: scrollTarget,
                    }),
                )
            })
        }
        const container = scrollContainer?.current

        updateScrollProgress()
        ;(container ?? window).addEventListener(
            'scroll',
            updateScrollProgress,
            {
                passive: true,
            },
        )
        window.addEventListener('resize', updateScrollProgress)

        return () => {
            window.cancelAnimationFrame(animationFrameId)
            ;(container ?? window).removeEventListener(
                'scroll',
                updateScrollProgress,
            )
            window.removeEventListener('resize', updateScrollProgress)
        }
    }, [logic, scrollContainer, scrollTarget])

    return {
        scrollX: 0,
        scrollXProgress: 0,
        scrollY: 0,
        scrollYProgress: state.scrollYProgress,
    }
}

function interpolate(
    value: number,
    inputRange: number[],
    outputRange: number[],
): number {
    if (inputRange.length === 0 || outputRange.length === 0) {
        return value
    }

    const lastIndex = Math.min(inputRange.length, outputRange.length) - 1
    if (value <= inputRange[0]) {
        return outputRange[0]
    }

    for (let index = 1; index <= lastIndex; index += 1) {
        if (value <= inputRange[index]) {
            const inputStart = inputRange[index - 1]
            const inputEnd = inputRange[index]
            const outputStart = outputRange[index - 1]
            const outputEnd = outputRange[index]
            const progress =
                inputEnd === inputStart
                    ? 1
                    : (value - inputStart) / (inputEnd - inputStart)

            return outputStart + (outputEnd - outputStart) * progress
        }
    }

    return outputRange[lastIndex]
}

export function useTransform(
    value: number,
    inputRange: number[],
    outputRange: number[],
): number {
    return interpolate(value, inputRange, outputRange)
}
