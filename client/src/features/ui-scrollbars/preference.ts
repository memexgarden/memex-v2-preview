import type { ScrollbarPreferenceReader } from '@/features/settings/types'

const ATTRIBUTE = 'data-hide-scrollbars'

export function bindScrollbarPreference(
    settings: ScrollbarPreferenceReader,
    target: Element = document.documentElement,
): () => void {
    let applied: boolean | undefined
    const sync = () => {
        const hidden =
            settings.state.settings?.hideScrollbars.config.enabled === true
        if (applied === hidden) return
        applied = hidden
        applyHideScrollbars(hidden, target)
    }
    const unsubscribe = settings.subscribe(sync)
    sync()
    return unsubscribe
}

export function applyHideScrollbars(
    hidden: boolean,
    target: Element = document.documentElement,
): void {
    if (hidden) {
        target.setAttribute(ATTRIBUTE, 'true')
    } else {
        target.removeAttribute(ATTRIBUTE)
    }
}

export function readAppliedHideScrollbars(target?: Element): boolean {
    return target?.getAttribute(ATTRIBUTE) === 'true'
}

export function observeHideScrollbars(
    target: Element,
    onChange: (hidden: boolean) => void,
): () => void {
    const update = () => onChange(readAppliedHideScrollbars(target))
    const observer = new MutationObserver(update)
    observer.observe(target, { attributeFilter: [ATTRIBUTE] })
    update()
    return () => observer.disconnect()
}
