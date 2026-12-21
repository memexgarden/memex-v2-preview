import type { IconKeys } from './types'

/**
 * Attached to an icon URL record whose icons are not all known up front, for
 * example icons that load through the mobile asset proxy. `useIcons` reads
 * missing icons through it and re-renders when one finished loading.
 */
export const LAZY_ICON_SOURCES = Symbol.for('memex.icons.lazySources')

export interface LazyIconSources {
    /** The icon URL if it is ready; otherwise null, and loading starts. */
    resolve(icon: IconKeys): string | null
    subscribe(listener: () => void): () => void
    getVersion(): number
}

type IconURLRecord = Partial<Record<IconKeys, string | null>>

export function getLazyIconSources(
    icons: IconURLRecord,
): LazyIconSources | undefined {
    return (icons as { [LAZY_ICON_SOURCES]?: LazyIconSources })[
        LAZY_ICON_SOURCES
    ]
}

const lazyIconViews = new WeakMap<
    IconURLRecord,
    { version: number; view: IconURLRecord }
>()

/**
 * A record view that fills missing icons from their lazy sources. A new view
 * per version, so a render that reads it sees icons that loaded since.
 */
export function getLazyIconsView(
    icons: IconURLRecord,
    sources: LazyIconSources,
    version: number,
): IconURLRecord {
    const cached = lazyIconViews.get(icons)
    if (cached && cached.version === version) {
        return cached.view
    }
    const view = new Proxy(icons, {
        get(target, property, receiver) {
            const value = Reflect.get(target, property, receiver) as unknown
            if (value != null || typeof property !== 'string') {
                return value
            }
            if (!Object.prototype.hasOwnProperty.call(target, property)) {
                return value
            }
            return sources.resolve(property as IconKeys)
        },
    })
    lazyIconViews.set(icons, { version, view })
    return view
}
