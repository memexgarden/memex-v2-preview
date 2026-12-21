import { WebsiteSessionBackground } from '@/features/website-session/background'
import type { WebsiteSessionBackgroundRemoteInterface } from '@/features/website-session/background/types'
import { WebsiteSessionStorage } from '@/features/website-session/storage'

export const websiteSessionBackground: WebsiteSessionBackgroundRemoteInterface =
    new WebsiteSessionBackground({
        storage: new WebsiteSessionStorage(
            typeof window === 'undefined' ? null : window,
        ),
        now: () => Date.now(),
    })
