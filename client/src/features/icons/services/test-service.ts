import type { IconKeys } from '@/features/icons/types'
import { ICON_EXT_PATH_REGISTRY } from '../constants'
import type { IconsServiceInterface } from './index'

export class TestIconsService implements IconsServiceInterface {
    private iconUrls: Partial<Record<IconKeys, string | null>> = {}

    async initialize(): Promise<void> {}

    setIconURL(icon: IconKeys, url: string | null) {
        this.iconUrls[icon] = url
    }

    getIconURL(icon: IconKeys): string {
        const url = this.iconUrls[icon] ?? ICON_EXT_PATH_REGISTRY[icon] ?? null
        if (!url) {
            throw new Error(
                `Icon "${icon}" does not have a registered file path`,
            )
        }
        return url
    }

    getAllIconURLs(): Record<IconKeys, string | null> {
        const iconURLs = {} as Record<IconKeys, string | null>
        for (const key of Object.keys(ICON_EXT_PATH_REGISTRY) as IconKeys[]) {
            iconURLs[key] =
                this.iconUrls[key] ?? ICON_EXT_PATH_REGISTRY[key] ?? null
        }
        return iconURLs
    }
}
