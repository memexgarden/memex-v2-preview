import { describe, expect, it, vi } from 'vitest'
import {
    NativeAppLinkService,
    type NativeAppLinkServiceDependencies,
} from './native-app-links'

const SHARE_EXTENSION_KEY = 'memexShareKey'

function createService(options: {
    platform: string
    getLinkingURL?: NativeAppLinkServiceDependencies['linking']['getLinkingURL']
    getInitialURL?: () => Promise<string | null>
    hasShareIntent?: boolean
}) {
    const getInitialURL = vi.fn(
        options.getInitialURL ?? (() => Promise.resolve(null)),
    )
    const linking: NativeAppLinkServiceDependencies['linking'] = {
        getInitialURL,
        addEventListener: () => ({ remove: () => undefined }),
        createURL: (path: string) => `memex://${path.replace(/^\//, '')}`,
    }
    if (options.getLinkingURL) {
        linking.getLinkingURL = options.getLinkingURL
    }
    const service = new NativeAppLinkService({
        platform: options.platform,
        linking,
        shareIntentModule: {
            hasShareIntent: (key) =>
                key === SHARE_EXTENSION_KEY && options.hasShareIntent === true,
        },
        shareExtensionKey: SHARE_EXTENSION_KEY,
    })
    return { service, getInitialURL }
}

describe('NativeAppLinkService on Android', () => {
    it('reads the launch deep link synchronously on frame 0', async () => {
        const { service, getInitialURL } = createService({
            platform: 'android',
            getLinkingURL: () => 'memex://?url=https%3A%2F%2Fexample.com',
        })

        expect(service.getInitialSearchParamsSync()).toEqual({
            url: 'https://example.com',
        })
        await expect(service.getInitialSearchParams()).resolves.toEqual({
            url: 'https://example.com',
        })
        expect(getInitialURL).not.toHaveBeenCalled()
    })

    it('resolves empty params synchronously when there is no launch link', () => {
        const { service, getInitialURL } = createService({
            platform: 'android',
            getLinkingURL: () => null,
        })

        expect(service.getInitialSearchParamsSync()).toEqual({})
        expect(getInitialURL).not.toHaveBeenCalled()
    })

    it('resolves a cold-start share intent synchronously', () => {
        const { service } = createService({
            platform: 'android',
            getLinkingURL: () => null,
            hasShareIntent: true,
        })

        expect(service.getInitialSearchParamsSync()).toEqual({
            dataUrl: SHARE_EXTENSION_KEY,
        })
    })

    it('falls back to the async launch link when getLinkingURL is unavailable', async () => {
        const { service, getInitialURL } = createService({
            platform: 'android',
            getInitialURL: () =>
                Promise.resolve('memex://?url=https%3A%2F%2Fexample.com'),
        })

        expect(service.getInitialSearchParamsSync()).toBeNull()
        await expect(service.getInitialSearchParams()).resolves.toEqual({
            url: 'https://example.com',
        })
        expect(getInitialURL).toHaveBeenCalledTimes(1)
    })

    it('throws when getLinkingURL throws so the caller reports the error', async () => {
        const failure = new Error('native module failed')
        const { service, getInitialURL } = createService({
            platform: 'android',
            getLinkingURL: () => {
                throw failure
            },
        })

        expect(() => service.getInitialSearchParamsSync()).toThrow(failure)
        await expect(service.getInitialSearchParams()).rejects.toBe(failure)
        expect(getInitialURL).not.toHaveBeenCalled()
    })
})

describe('NativeAppLinkService on iOS', () => {
    it('reads the launch link synchronously and ignores share intents', () => {
        const { service } = createService({
            platform: 'ios',
            getLinkingURL: () => 'memex://?url=https%3A%2F%2Fexample.com',
            hasShareIntent: true,
        })

        expect(service.getInitialSearchParamsSync()).toEqual({
            url: 'https://example.com',
        })
    })
})
