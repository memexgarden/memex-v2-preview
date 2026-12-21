export type QueueAutomationClock = {
    now: () => Date
    sleep: (milliseconds: number) => Promise<void>
}

export const systemQueueAutomationClock: QueueAutomationClock = {
    now: () => new Date(),
    sleep: (milliseconds: number) =>
        new Promise((resolve) => setTimeout(resolve, milliseconds)),
}

export type QueueAutomationState<TCursor = string | null> = {
    cursor: TCursor | null
    dayKey: string
    processedToday: number
    processedTotal: number
    lastProcessedAt: string | null
    lastProcessedItemId: string | null
}

export type QueueAutomationStateStore<TCursor = string | null> = {
    read: () => Promise<QueueAutomationState<TCursor> | null>
    write: (state: QueueAutomationState<TCursor>) => Promise<void>
}

export type QueueAutomationSourceResult<TItem, TCursor = string | null> = {
    item: TItem | null
    nextCursor: TCursor | null
}

/**
 * The source should return the next eligible item and the cursor needed to
 * find the following item. That keeps the runner resumable after each send.
 */
export type QueueAutomationSource<TItem, TCursor = string | null> = (input: {
    cursor: TCursor | null
}) => Promise<QueueAutomationSourceResult<TItem, TCursor>>

export type QueueAutomationPacing =
    | {
          kind: 'continuous'
          minDelayMs: number
          maxDelayMs: number
      }
    | {
          kind: 'burst'
          itemsPerWindow: number
          windowMs: number
      }

export type QueueAutomationRunReason =
    | 'completed'
    | 'source-exhausted'
    | 'run-limit-reached'
    | 'daily-limit-reached'
    | 'cursor-stalled'

export type QueueAutomationRunSummary<TCursor = string | null> = {
    processedCount: number
    sourceCalls: number
    reason: QueueAutomationRunReason
    state: QueueAutomationState<TCursor>
}

export type QueueAutomationOptions<TItem, TCursor = string | null> = {
    source: QueueAutomationSource<TItem, TCursor>
    handleItem: (
        item: TItem,
        context: {
            index: number
            state: QueueAutomationState<TCursor>
        },
    ) => Promise<void>
    getItemId: (item: TItem) => string
    pacing: QueueAutomationPacing
    stateStore?: QueueAutomationStateStore<TCursor>
    maxItemsPerRun?: number
    maxItemsPerDay?: number
    clock?: QueueAutomationClock
    random?: () => number
}

function normalizePositiveInteger(value: number, fallback: number): number {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

export function getLocalDayKey(date = new Date()): string {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

export function createMemoryQueueAutomationStateStore<TCursor = string | null>(
    initialState: QueueAutomationState<TCursor> | null = null,
): QueueAutomationStateStore<TCursor> {
    let state = initialState

    return {
        async read() {
            return state
        },
        async write(nextState) {
            state = nextState
        },
    }
}

function createDefaultState<TCursor = string | null>(
    now = new Date(),
): QueueAutomationState<TCursor> {
    return {
        cursor: null,
        dayKey: getLocalDayKey(now),
        processedToday: 0,
        processedTotal: 0,
        lastProcessedAt: null,
        lastProcessedItemId: null,
    }
}

function resetDailyCountersIfNeeded<TCursor>(
    state: QueueAutomationState<TCursor>,
    now = new Date(),
): QueueAutomationState<TCursor> {
    const currentDayKey = getLocalDayKey(now)
    if (state.dayKey === currentDayKey) {
        return state
    }

    return {
        ...state,
        dayKey: currentDayKey,
        processedToday: 0,
    }
}

function getDelayMs(
    pacing: QueueAutomationPacing,
    random: () => number,
): number {
    if (pacing.kind === 'burst') {
        const itemsPerWindow = normalizePositiveInteger(
            pacing.itemsPerWindow,
            1,
        )
        const windowMs = normalizePositiveInteger(pacing.windowMs, 1)
        return Math.max(0, Math.floor(windowMs / itemsPerWindow))
    }

    const minDelayMs = normalizePositiveInteger(pacing.minDelayMs, 0)
    const maxDelayMs = normalizePositiveInteger(pacing.maxDelayMs, minDelayMs)
    const lowerBound = Math.min(minDelayMs, maxDelayMs)
    const upperBound = Math.max(minDelayMs, maxDelayMs)
    const span = upperBound - lowerBound
    if (span === 0) {
        return lowerBound
    }

    return lowerBound + Math.floor(random() * (span + 1))
}

export async function runPacedQueueAutomation<TItem, TCursor = string | null>(
    options: QueueAutomationOptions<TItem, TCursor>,
): Promise<QueueAutomationRunSummary<TCursor>> {
    const clock = options.clock ?? systemQueueAutomationClock
    const random = options.random ?? Math.random
    const stateStore =
        options.stateStore ?? createMemoryQueueAutomationStateStore<TCursor>()

    let state =
        (await stateStore.read()) ?? createDefaultState<TCursor>(clock.now())
    state = resetDailyCountersIfNeeded(state, clock.now())
    await stateStore.write(state)

    const runLimit = normalizePositiveInteger(
        options.maxItemsPerRun ?? Number.POSITIVE_INFINITY,
        Number.POSITIVE_INFINITY,
    )
    const dailyLimit = normalizePositiveInteger(
        options.maxItemsPerDay ?? Number.POSITIVE_INFINITY,
        Number.POSITIVE_INFINITY,
    )

    let processedCount = 0
    let sourceCalls = 0
    let remainingRunLimit = runLimit
    let remainingDailyLimit = Math.max(0, dailyLimit - state.processedToday)
    let reason: QueueAutomationRunReason = 'completed'

    while (remainingRunLimit > 0 && remainingDailyLimit > 0) {
        state = resetDailyCountersIfNeeded(state, clock.now())
        remainingDailyLimit = Math.max(0, dailyLimit - state.processedToday)
        if (remainingDailyLimit <= 0) {
            reason = 'daily-limit-reached'
            break
        }

        const fetchCursor = state.cursor
        const sourceResult = await options.source({ cursor: fetchCursor })
        sourceCalls += 1

        if (sourceResult.item == null) {
            if (sourceResult.nextCursor !== fetchCursor) {
                state = {
                    ...state,
                    cursor: sourceResult.nextCursor ?? null,
                }
                await stateStore.write(state)
            }

            reason =
                sourceResult.nextCursor === fetchCursor
                    ? 'cursor-stalled'
                    : 'source-exhausted'
            break
        }

        const itemId = options.getItemId(sourceResult.item)
        await options.handleItem(sourceResult.item, {
            index: processedCount,
            state,
        })

        processedCount += 1
        remainingRunLimit -= 1
        remainingDailyLimit -= 1
        state = {
            ...state,
            cursor: sourceResult.nextCursor ?? null,
            processedToday: state.processedToday + 1,
            processedTotal: state.processedTotal + 1,
            lastProcessedAt: clock.now().toISOString(),
            lastProcessedItemId: itemId,
        }
        await stateStore.write(state)

        if (
            sourceResult.nextCursor != null &&
            sourceResult.nextCursor === fetchCursor
        ) {
            reason = 'cursor-stalled'
            break
        }

        if (remainingRunLimit <= 0) {
            reason = 'run-limit-reached'
            break
        }

        if (remainingDailyLimit <= 0) {
            reason = 'daily-limit-reached'
            break
        }

        if (sourceResult.nextCursor == null) {
            reason = 'completed'
            break
        }

        const delayMs = getDelayMs(options.pacing, random)
        if (delayMs > 0) {
            await clock.sleep(delayMs)
        }
    }

    return {
        processedCount,
        sourceCalls,
        reason,
        state,
    }
}
