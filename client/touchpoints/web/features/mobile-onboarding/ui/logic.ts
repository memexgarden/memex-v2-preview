import { Logic } from '@app/common/features/core/logic/logic'
import type { NavigateFunction } from 'react-router-dom'
import { MOBILE_ONBOARDING_COMPLETE_MESSAGE_TYPE } from '@app/common/features/onboarding/mobile-onboarding-bridge'
import { isNativeHostCapabilityAvailable } from '@/features/ui-environment/host-environment'

type WindowWithMobileBridge = Window & {
    ReactNativeWebView?: { postMessage(message: string): void }
}

function getCloudParticleCount(viewportWidth: number) {
    return viewportWidth >= 1366 ? 680 : viewportWidth >= 768 ? 620 : 460
}

export class MobileOnboardingLogic extends Logic<
    object,
    { cloudParticleCount: number }
> {
    readonly heroRef = { current: null as HTMLElement | null }
    constructor(deps: object) {
        super({
            deps,
            initialState: {
                cloudParticleCount:
                    typeof window === 'undefined'
                        ? 620
                        : getCloudParticleCount(window.innerWidth),
            },
        })
    }
    protected async onInitialize(): Promise<void> {
        const update = () =>
            this.setState({
                cloudParticleCount: getCloudParticleCount(window.innerWidth),
            })
        update()
        window.addEventListener('resize', update)
        this.registerCleanup(() => window.removeEventListener('resize', update))
    }
    completeOnboarding = (href: string, navigate: NavigateFunction): void => {
        if (typeof window !== 'undefined') {
            const bridge = (window as WindowWithMobileBridge).ReactNativeWebView
            if (
                isNativeHostCapabilityAvailable(window, 'nativeShell') &&
                typeof bridge?.postMessage === 'function'
            ) {
                const payload = JSON.stringify({
                    type: MOBILE_ONBOARDING_COMPLETE_MESSAGE_TYPE,
                })
                // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage is the React Native WebView bridge and takes a single string argument with no targetOrigin.
                bridge.postMessage(payload)
            }
        }

        navigate(href)
    }
}
