import { CardPanel } from '@/features/core/ui/coss/card'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Card } from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { FC } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useUIContext } from '@/ui-scripts/context-provider'
import { AnimatedLandingHeroIconMarqueeBackground } from '@/features/sharing/ui/hero-icon-marquee-background'
import { useLogic } from '@/features/core/logic/use-logic'
import { SharedResourceInvitePageLogic } from './shared-resource-invite-page-logic'
export const SharedResourceInvitePage: FC<{
    inviteId: string
}> = ({ inviteId }) => {
    const context = useUIContext()
    const navigate = useNavigate()
    const location = useLocation()
    const { state } = useLogic({
        LogicClass: SharedResourceInvitePageLogic,
        deps: {},
        inputs: {
            inviteId,
            searchString: location.search,
            search: context.bgModules.search,
            navigate,
        },
    })
    if (state.loadState === 'running' || state.loadState === 'success') {
        return (
            <div
                className={cn(
                    'relative min-h-screen flex items-center justify-center p-6',
                    undefined,
                )}
            >
                <SharedInviteHeroBackground />
                <Spinner />
            </div>
        )
    }
    return (
        <div
            className={cn(
                'relative min-h-screen flex items-center justify-center p-6',
                undefined,
            )}
        >
            <SharedInviteHeroBackground />
            <Card
                className={cn('relative z-1 w-full max-w-120', undefined)}
                style={undefined}
            >
                <CardPanel>
                    <span>Shared invite unavailable</span>
                    <span className={cn(undefined, 'text-muted-foreground')}>
                        {state.errorMessage ??
                            'This shared invite could not be claimed.'}
                    </span>
                </CardPanel>
            </Card>
        </div>
    )
}
const SharedInviteHeroBackground: FC = () => {
    return <AnimatedLandingHeroIconMarqueeBackground opacity={1} />
}
