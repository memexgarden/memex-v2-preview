interface HighlightingTooltipShortcutConsumer {
    hasShortcutSelection(): boolean
    isShortcutDocumentFocused(): boolean
    isTopLevelShortcutDocument(): boolean
}

type HighlightingTooltipRuntimeGlobal = typeof globalThis & {
    __memexHighlightingTooltipShortcutConsumers?: WeakMap<
        object,
        Set<HighlightingTooltipShortcutConsumer>
    >
}

function getHighlightingTooltipShortcutConsumers(): WeakMap<
    object,
    Set<HighlightingTooltipShortcutConsumer>
> {
    const global = globalThis as HighlightingTooltipRuntimeGlobal
    const consumers =
        global.__memexHighlightingTooltipShortcutConsumers ??
        new WeakMap<object, Set<HighlightingTooltipShortcutConsumer>>()

    global.__memexHighlightingTooltipShortcutConsumers = consumers
    return consumers
}

export function registerHighlightingTooltipShortcutConsumer(
    events: object,
    consumer: HighlightingTooltipShortcutConsumer,
): void {
    const consumers = getHighlightingTooltipShortcutConsumers()
    const eventConsumers = consumers.get(events) ?? new Set()

    eventConsumers.add(consumer)
    consumers.set(events, eventConsumers)
}

export function unregisterHighlightingTooltipShortcutConsumer(
    events: object,
    consumer: HighlightingTooltipShortcutConsumer,
): void {
    const consumers = getHighlightingTooltipShortcutConsumers()
    const eventConsumers = consumers.get(events)
    eventConsumers?.delete(consumer)
    if (eventConsumers?.size === 0) {
        consumers.delete(events)
    }
}

export function hasShortcutSelection(events: object): boolean {
    const owner = getHighlightingTooltipShortcutConsumer(events)
    return owner?.hasShortcutSelection() === true
}

export function getHighlightingTooltipShortcutConsumer(
    events: object,
): HighlightingTooltipShortcutConsumer | null {
    const consumers = [
        ...(getHighlightingTooltipShortcutConsumers().get(events) ?? []),
    ]
    const selectedConsumers = consumers.filter((consumer) =>
        consumer.hasShortcutSelection(),
    )
    const focusedSelectedConsumers = selectedConsumers.filter((consumer) =>
        consumer.isShortcutDocumentFocused(),
    )
    const topLevelConsumers = consumers.filter((consumer) =>
        consumer.isTopLevelShortcutDocument(),
    )

    return (
        focusedSelectedConsumers.at(-1) ??
        selectedConsumers.at(-1) ??
        topLevelConsumers.at(-1) ??
        consumers.at(-1) ??
        null
    )
}
