import {
    Card,
    CardHeader,
    CardTitle,
    CardDescription,
    CardPanel,
    CardFooter,
} from '@/features/core/ui/coss/card'
import { SourceIcon } from '@/features/icons/source-icon'
import { Button } from '@/features/core/ui/coss/button'

import { useLocation, useNavigate } from 'react-router-dom'

import type { IconSource } from '@/features/icons/types'
import { MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM } from '@app/common/features/auth/mobile-oauth-bridge'

import { buildAuthRedirectPath } from '@/features/auth'
import { useUIContext } from '@/ui-scripts/context-provider'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { MobileOnboardingLogic } from './logic'
import { GlobeIcon } from '@/features/icons'

const SOURCE_ICONS: Array<{
    label: string
    icon: IconSource
    originalImage?: boolean
}> = [
    { label: 'X', icon: 'xLogo', originalImage: true },
    { label: 'YouTube', icon: 'youtubeLogo', originalImage: true },
    { label: 'Reddit', icon: 'reddit', originalImage: true },
    { label: 'Web', icon: GlobeIcon },
    { label: 'TikTok', icon: 'tiktokLogo', originalImage: true },
]

const SHARE_TO_IMAGE_SRC = '/public/files/images/share-to-0.5.webp'

function getPreservedMobileSearch(search: string): string {
    const currentParams = new URLSearchParams(search)
    const preservedParams = new URLSearchParams()

    for (const key of [
        'mobilePreview',
        'mobilePlatform',
        MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM,
    ]) {
        const value = currentParams.get(key)
        if (value != null) {
            preservedParams.set(key, value)
        }
    }

    const queryString = preservedParams.toString()
    return queryString.length > 0 ? `?${queryString}` : ''
}

function buildDashboardPath(search: string): string {
    return `/dashboard${getPreservedMobileSearch(search)}`
}

export default function MobileOnboardingPage() {
    const location = useLocation()
    const navigate = useNavigate()
    const { globalLogic } = useUIContext()
    const globalState = useLogicState(globalLogic)
    const hasAuthSession = globalState.hasAuthSession
    const { logic } = useLogic({
        LogicClass: MobileOnboardingLogic,
        deps: {},
    })
    const { heroRef } = logic
    const preservedSearch = getPreservedMobileSearch(location.search)
    const dashboardPath = buildDashboardPath(location.search)
    const primaryActionHref = (() => {
        if (hasAuthSession) {
            return dashboardPath
        }

        return buildAuthRedirectPath({
            pathname: '/dashboard',
            search: preservedSearch,
        })
    })()

    return (
        <main
            ref={heroRef}
            className="flex min-h-dvh items-center justify-center p-4"
        >
            <Card className="w-full max-w-lg">
                <CardHeader>
                    <CardTitle render={<h1 />}>
                        Save your
                        <br />
                        favourite
                        <br />
                        content
                    </CardTitle>
                    <CardDescription>
                        Use the &quot;share-to&quot; action to
                        <br />
                        save anything on the go
                    </CardDescription>
                </CardHeader>
                <CardPanel>
                    <div className="flex flex-col gap-6">
                        <div className="flex flex-wrap items-center gap-4">
                            {SOURCE_ICONS.map((item) => (
                                <span key={item.label} aria-label={item.label}>
                                    <SourceIcon
                                        icon={item.icon}
                                        originalImage={item.originalImage}
                                    />
                                </span>
                            ))}
                        </div>
                        <ResolvedImage
                            src={SHARE_TO_IMAGE_SRC}
                            className="w-full object-contain"
                            alt="iPhone share sheet showing Memex in the share-to flow"
                        />
                    </div>
                </CardPanel>
                <CardFooter>
                    <Button
                        type="button"
                        onClick={() =>
                            logic.completeOnboarding(
                                primaryActionHref,
                                navigate,
                            )
                        }
                        className="w-full"
                    >
                        Get started
                    </Button>
                </CardFooter>
            </Card>
        </main>
    )
}
