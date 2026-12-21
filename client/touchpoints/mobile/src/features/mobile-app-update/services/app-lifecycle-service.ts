import {
    AppState,
    Appearance,
    useColorScheme,
    type ColorSchemeName,
} from 'react-native'
import type { AppLifecycleServiceInterface } from './types'

export interface AppLifecycleServiceDependencies {
    platform: 'ios' | 'android'
    appState: typeof AppState
    appearance: typeof Appearance
    scheduleAfterPaint(listener: () => void): unknown
}

export class AppLifecycleService implements AppLifecycleServiceInterface {
    constructor(private readonly deps: AppLifecycleServiceDependencies) {}

    isActive(): boolean {
        return this.deps.appState.currentState === 'active'
    }

    subscribe(listener: (isActive: boolean) => void): () => void {
        const subscription = this.deps.appState.addEventListener(
            'change',
            (state) => listener(state === 'active'),
        )
        const focus =
            this.deps.platform === 'android'
                ? this.deps.appState.addEventListener('focus', () =>
                      listener(true),
                  )
                : undefined
        const blur =
            this.deps.platform === 'android'
                ? this.deps.appState.addEventListener('blur', () =>
                      listener(false),
                  )
                : undefined
        return () => {
            subscription.remove()
            focus?.remove()
            blur?.remove()
        }
    }

    getSystemColorScheme(): ColorSchemeName | null | undefined {
        return this.deps.appearance.getColorScheme()
    }

    subscribeWhenActive(listener: () => void): () => void {
        let wasActive = false
        return this.subscribe((isActive) => {
            const shouldNotify =
                isActive && (this.deps.platform !== 'android' || !wasActive)
            wasActive = isActive
            if (shouldNotify) listener()
        })
    }

    runAfterInteractions(listener: () => void): void {
        this.deps.scheduleAfterPaint(listener)
    }

    runAfterPaint(listener: () => void): void {
        this.deps.scheduleAfterPaint(listener)
    }
}

export function useAppLifecycleSystemColorScheme(): ColorSchemeName | null {
    return useColorScheme()
}
