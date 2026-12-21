import type { NativeHostInstance } from '../self-hosting/types'

export type HostPresentation = 'web' | 'touch'
export type HostDeviceType = 'desktop' | 'tablet' | 'phone'

export interface NativeHostCapabilities {
    nativeShell: boolean
    nativeOAuth: boolean
    nativePurchases: boolean
    nativeRestorePurchases: boolean
    nativeShare: boolean
    nativeBrowser: boolean
    /** Native shell resizes the WebView to stay above the on-screen keyboard, so web surfaces should not add visualViewport keyboard insets. */
    nativeKeyboardAvoidance?: boolean
    /** Native shell can switch to another Memex instance (MEMEX_MOBILE_SELECT_INSTANCE_REQUEST). */
    nativeInstanceSelection?: boolean
}

export type { NativeHostInstance } from '../self-hosting/types'

export interface HostEnvironment {
    presentation: HostPresentation
    deviceType: HostDeviceType
    capabilities: NativeHostCapabilities
    instance?: NativeHostInstance
}

export type HostEnvironmentWindow = Window & {
    __memexHostEnvironment?: unknown
}

export const getNativeHostEnvironment = (
    windowObject: Window,
): HostEnvironment | undefined => {
    const value = (windowObject as HostEnvironmentWindow).__memexHostEnvironment

    if (!value || typeof value !== 'object') {
        return undefined
    }

    const candidate = value as Partial<HostEnvironment>
    if (
        (candidate.presentation !== 'web' &&
            candidate.presentation !== 'touch') ||
        (candidate.deviceType !== 'desktop' &&
            candidate.deviceType !== 'tablet' &&
            candidate.deviceType !== 'phone') ||
        !candidate.capabilities ||
        typeof candidate.capabilities !== 'object'
    ) {
        return undefined
    }

    const capabilities =
        candidate.capabilities as Partial<NativeHostCapabilities>
    const requiredCapabilityNames: Array<
        Exclude<
            keyof NativeHostCapabilities,
            'nativeKeyboardAvoidance' | 'nativeInstanceSelection'
        >
    > = [
        'nativeShell',
        'nativeOAuth',
        'nativePurchases',
        'nativeRestorePurchases',
        'nativeShare',
        'nativeBrowser',
    ]

    if (
        requiredCapabilityNames.some(
            (name) => typeof capabilities[name] !== 'boolean',
        )
    ) {
        return undefined
    }

    return {
        presentation: candidate.presentation,
        deviceType: candidate.deviceType,
        capabilities: capabilities as NativeHostCapabilities,
        instance: parseNativeHostInstance(candidate.instance),
    }
}

const parseNativeHostInstance = (
    value: unknown,
): NativeHostInstance | undefined => {
    if (!value || typeof value !== 'object') return undefined
    const candidate = value as Partial<
        Record<keyof NativeHostInstance, unknown>
    >
    if (
        typeof candidate.defaultOrigin !== 'string' ||
        (candidate.selectedOrigin !== null &&
            typeof candidate.selectedOrigin !== 'string')
    ) {
        return undefined
    }
    return {
        defaultOrigin: candidate.defaultOrigin,
        selectedOrigin: candidate.selectedOrigin,
    }
}

export const isNativeHostCapabilityAvailable = (
    windowObject: Window,
    capability: keyof NativeHostCapabilities,
): boolean =>
    getNativeHostEnvironment(windowObject)?.capabilities[capability] === true

export const isNativeTouchPresentation = (windowObject: Window): boolean =>
    getNativeHostEnvironment(windowObject)?.presentation === 'touch'

/** The native app pads the bottom edge itself, so web surfaces add no bottom inset inside it. */
export function isNativeAppShell(): boolean {
    return (
        typeof window !== 'undefined' &&
        getNativeHostEnvironment(window)?.capabilities.nativeShell === true
    )
}
