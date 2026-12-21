import { Button } from '@/features/core/ui/coss/button'

import { cn } from '@/features/core/ui/coss/lib/utils'

import {
    useEffect,
    useRef,
    type FC,
    type ReactNode,
    type RefObject,
} from 'react'

import { useInView, useScroll, useTransform } from './view-hooks'

import { useLogic } from '@/features/core/logic/use-logic'
import { IntroSectionLogic } from './intro-section-logic'
import { ChevronDownIcon } from '@/features/icons'

interface HeroIntroStep {
    text: string
    subtext?: string
}

interface HeroIntroSection {
    id: string
    steps: HeroIntroStep[]
}

type AmbientToggleProps = {
    disableAmbientGate?: boolean
}

export const ParticleVortex: FC<
    {
        containerRef: RefObject<HTMLElement | null>
        particleCount?: number
        disableMouseInteraction?: boolean
        circleSize?: number
        speedMultiplier?: number
        alphaMultiplier?: number
        minSize?: number
        maxSize?: number
        fixedCenter?: {
            x: number
            y: number
        }
        colorRgb?: string
    } & AmbientToggleProps
> = () => (
    <canvas
        aria-hidden="true"
        className={
            'absolute top-0 left-0 w-full h-full pointer-events-none z-0'
        }
    />
)

export const FloatingStars: FC<
    {
        containerRef: RefObject<HTMLElement | null>
        particleCount?: number
        colorRgb?: string
        minSize?: number
        maxSize?: number
        minAlpha?: number
        maxAlpha?: number
        maxSpeed?: number
    } & AmbientToggleProps
> = () => (
    <canvas
        aria-hidden="true"
        className={
            'absolute top-0 left-0 w-full h-full pointer-events-none z-0'
        }
    />
)

const renderHighlightedText = (text: string): ReactNode => {
    const parts = text.split(/\{\{|\}\}/)
    if (parts.length === 1) {
        return text
    }

    return parts.map((part, index) => {
        if (index % 2 === 1) {
            return (
                <span key={index} className={'px-1'}>
                    {part}
                </span>
            )
        }
        return part
    })
}

export const IntroSection: FC<{ section: HeroIntroSection }> = ({
    section,
}) => {
    const containerRef = useRef<HTMLDivElement>(null)
    const isInView = useInView(containerRef)
    const isBlackHoleHero = section.id === 'black-hole-hero'
    const { logic, state: introSectionState } = useLogic({
        LogicClass: IntroSectionLogic,
        deps: {},
    })
    const isMobile = introSectionState.isMobile
    const { scrollYProgress } = useScroll({ target: containerRef })

    // Effect: matchMedia "change" listener that keeps the mobile layout flag in
    // step with the viewport width.
    useEffect(() => {
        if (typeof window === 'undefined' || !window.matchMedia) {
            return
        }

        const mobileQuery = window.matchMedia('(max-width: 968px)')
        const updateIsMobile = () => {
            logic.setMobile(mobileQuery.matches)
        }
        updateIsMobile()
        mobileQuery.addEventListener('change', updateIsMobile)

        return () => {
            mobileQuery.removeEventListener('change', updateIsMobile)
        }
    }, [logic])

    const opacity = useTransform(scrollYProgress, [0.5, 0.95], [1, 0])
    const y = useTransform(scrollYProgress, [0.5, 0.6], [0, -100])
    const scale = useTransform(scrollYProgress, [0, 0.8], [0.8, 1])

    return (
        <div
            ref={containerRef}
            className={
                'relative snap-start snap-always py-8 px-6 overflow-clip'
            }
        >
            {isBlackHoleHero && isInView && (
                <ParticleVortex
                    containerRef={containerRef}
                    particleCount={isMobile ? 900 : 1800}
                    disableAmbientGate={isMobile}
                    disableMouseInteraction
                    fixedCenter={{ x: 0.5, y: 0.64 }}
                />
            )}
            <div
                className={
                    'sticky top-1/3 h-96 flex items-start justify-center px-6 self-start pb-8 z-2'
                }
            >
                <div
                    className="z-2 flex flex-col items-center gap-6"
                    style={{
                        opacity,
                        transform: `translateY(${y}px) scale(${scale})`,
                    }}
                >
                    <h2>{renderHighlightedText(section.steps[0].text)}</h2>
                    {section.steps[0].subtext ? (
                        <div
                            className={
                                'text-lg text-muted-foreground max-w-xl m-0'
                            }
                        >
                            {section.steps[0].subtext}
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    )
}

export const ScrollIndicator: FC = () => {
    const { scrollYProgress } = useScroll()
    const opacity = useTransform(
        scrollYProgress,
        [0.01, 0.05, 0.95, 0.99],
        [0, 1, 1, 0],
    )

    const scrollToNext = () => {
        window.scrollBy({
            top: window.innerHeight * 0.8,
            behavior: 'smooth',
        })
    }

    return (
        <Button
            style={{ opacity }}
            onClick={scrollToNext}
            className={
                'h-auto min-h-0 fixed bottom-10 left-1/2 -translate-x-1/2 flex flex-row items-center z-100 cursor-pointer'
            }
        >
            {
                <>
                    <span className="contents">scroll to continue</span>
                    <div>
                        <ChevronDownIcon size="20px" className="shrink-0" />
                    </div>
                </>
            }
        </Button>
    )
}
