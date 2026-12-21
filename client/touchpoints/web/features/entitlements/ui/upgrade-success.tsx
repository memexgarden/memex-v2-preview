import {
    Card,
    CardHeader,
    CardTitle,
    CardDescription,
} from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'

import { useEffect, type FC } from 'react'
import confetti from 'canvas-confetti'
import { CheckIcon } from '@/features/icons'

export const UpgradeSuccessPage: FC = () => {
    // Effect: updates the browser tab title and starts the confetti animation.
    useEffect(() => {
        document.title = 'Memex Checkout'
        const count = 200
        const defaults = {
            origin: { y: 0.7 },
        }

        function fire(
            particleRatio: number,
            opts: {
                spread?: number
                startVelocity?: number
                decay?: number
                scalar?: number
            },
        ) {
            confetti({
                ...defaults,
                ...opts,
                particleCount: Math.floor(count * particleRatio),
            })
        }

        fire(0.25, {
            spread: 26,
            startVelocity: 55,
        })
        fire(0.2, {
            spread: 60,
        })
        fire(0.35, {
            spread: 100,
            decay: 0.91,
            scalar: 0.8,
        })
        fire(0.1, {
            spread: 120,
            startVelocity: 25,
            decay: 0.92,
            scalar: 1.2,
        })
        fire(0.1, {
            spread: 120,
            startVelocity: 45,
        })
    }, [])

    return (
        <div
            className={cn(
                'flex min-h-dvh w-full items-center justify-center p-4 text-center',
                undefined,
            )}
        >
            <Card className="w-full max-w-md">
                <CardHeader className="items-center">
                    <CheckIcon className="mb-2.5 shrink-0" />
                    <CardTitle render={<h1 />} className="mb-2.5">
                        Return to Memex
                    </CardTitle>
                    <CardDescription>
                        You can close this tab and check your credit balance in
                        Memex.
                    </CardDescription>
                </CardHeader>
            </Card>
        </div>
    )
}
