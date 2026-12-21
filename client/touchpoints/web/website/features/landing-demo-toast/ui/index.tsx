import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Alert,
    AlertTitle,
    AlertDescription,
    AlertAction,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import type { FC } from 'react'
import {
    LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
    LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
    LANDING_DEMO_TOAST_TITLE_FALLBACK,
    getLandingDemoToastFromSearch,
    setLandingDemoToastSearchParams,
    type LandingDemoToastConfig,
} from '../index'
import { LandingDemoToastProvider, useLandingDemoToastConfig } from './context'
import { LandingDemoToastLogic } from './landing-demo-toast-logic'
import { useLogic } from '@/features/core/logic/use-logic'
import { XIcon } from '@/features/icons'

export {
    LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
    LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
    LANDING_DEMO_TOAST_TITLE_FALLBACK,
    LandingDemoToastProvider,
    getLandingDemoToastFromSearch,
    setLandingDemoToastSearchParams,
    type LandingDemoToastConfig,
}
export const LandingDemoToast: FC = () => {
    const config = useLandingDemoToastConfig()
    const websiteInputs1: ConstructorParameters<
        typeof LandingDemoToastLogic
    >[0]['initialInputs'] = {
        config,
    }
    const { logic, state } = useLogic({
        LogicClass: LandingDemoToastLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    const toast = logic.getToast(state, config)
    if (!toast || !state.isVisible) {
        return null
    }
    return (
        <div
            className={cn(
                'fixed top-17 left-1/2 -translate-x-1/2 z-2147483647 w-full max-w-md px-4',
                undefined,
            )}
        >
            <Alert role="status" className="">
                <AlertTitle>{toast.title}</AlertTitle>
                <AlertDescription>{toast.subtitle}</AlertDescription>
                <AlertAction>
                    <Button
                        variant="secondary"
                        size="icon-sm"
                        onClick={logic.close}
                        aria-label="Close demo notice"
                    >
                        <XIcon size="16px" className="shrink-0" />
                    </Button>
                </AlertAction>
            </Alert>
        </div>
    )
}
