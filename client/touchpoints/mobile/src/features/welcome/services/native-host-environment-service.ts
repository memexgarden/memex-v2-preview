import type { ScaledSize } from 'react-native'

interface NativeWindowDimensions {
    width: number
    height: number
    scale: number
    fontScale: number
}

export interface NativeHostEnvironmentServiceInterface {
    isNativeDesktopHost(): boolean
    isNativeTabletHost(): boolean
    getWindowDimensions(): NativeWindowDimensions
    subscribeToWindowDimensions(
        listener: (dimensions: NativeWindowDimensions) => void,
    ): () => void
}

export interface NativeHostEnvironmentServiceDependencies {
    platform: 'ios' | 'android'
    isPad: boolean
    isMacCatalyst: boolean
    interfaceIdiom: string | undefined
    nativeModule:
        | {
              isIOSAppOnMac?: boolean
          }
        | undefined
    dimensions: {
        get(dimension: 'window'): ScaledSize
        addEventListener(
            type: 'change',
            listener: (event: { window: ScaledSize }) => void,
        ): { remove(): void }
    }
}

export class NativeHostEnvironmentService implements NativeHostEnvironmentServiceInterface {
    constructor(
        private readonly deps: NativeHostEnvironmentServiceDependencies,
    ) {}

    isNativeDesktopHost(): boolean {
        return (
            this.deps.platform === 'ios' &&
            (this.deps.nativeModule?.isIOSAppOnMac === true ||
                this.deps.isMacCatalyst ||
                this.deps.interfaceIdiom === 'mac')
        )
    }

    isNativeTabletHost(): boolean {
        return this.deps.platform === 'ios' && this.deps.isPad
    }

    getWindowDimensions(): NativeWindowDimensions {
        return this.deps.dimensions.get('window')
    }

    subscribeToWindowDimensions(
        listener: (dimensions: NativeWindowDimensions) => void,
    ): () => void {
        const subscription = this.deps.dimensions.addEventListener(
            'change',
            (event) => listener(event.window),
        )
        return () => subscription.remove()
    }
}
