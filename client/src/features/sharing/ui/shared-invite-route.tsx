import { CardPanel } from '@/features/core/ui/coss/card'
import { Card } from '@/features/core/ui/coss/card'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { FC } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useUIContext } from '@/ui-scripts/context-provider'
import { AnimatedLandingHeroIconMarqueeBackground } from '@/features/sharing/ui/hero-icon-marquee-background'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    SharedInviteRouteLogic,
    type SharedInviteRouteLogicProps,
} from './shared-invite-route-logic'
export const SharedInviteRoute: FC<
    Pick<SharedInviteRouteLogicProps, 'buildAuthRedirectPath'>
> = ({ buildAuthRedirectPath }) => {
    const context = useUIContext()
    const location = useLocation()
    const navigate = useNavigate()
    const key = new URLSearchParams(location.search).get('key')?.trim() ?? ''
    const { state } = useLogic({
        LogicClass: SharedInviteRouteLogic,
        deps: {
            auth: context.bgModules.auth,
            errorHandling: context.bgModules.errorHandling,
        },
        inputs: {
            key,
            pathname: location.pathname,
            searchString: location.search,
            search: context.bgModules.search,
            navigate,
            buildAuthRedirectPath,
        },
    })
    return (
        <div
            className={cn(
                'relative min-h-screen flex items-center justify-center p-6',
                undefined,
            )}
        >
            <SharedInviteHeroBackground />
            {state.errorMessage ? (
                <Card
                    className={cn('relative z-1 w-full max-w-120', undefined)}
                    style={undefined}
                >
                    <CardPanel>
                        <span>Shared invite unavailable</span>
                        <span
                            className={cn(undefined, 'text-muted-foreground')}
                        >
                            {state.errorMessage}
                        </span>
                    </CardPanel>
                </Card>
            ) : (
                <Spinner />
            )}
        </div>
    )
}
const SharedInviteHeroBackground: FC = () => {
    return <AnimatedLandingHeroIconMarqueeBackground opacity={1} />
}
