export type ConsoleMethodName =
    | 'error'
    | 'warn'
    | 'log'
    | 'info'
    | 'debug'
    | 'trace'

export interface ExpectedConsoleCall {
    id?: string
    method?: ConsoleMethodName
    messageExact?: string
    messageIncludes?: string
    messageStartsWith?: string
    messageMatches?: RegExp
    argsMatch?: (args: unknown[]) => boolean
    minCalls?: number
    maxCalls?: number
}

export interface MatchedConsoleCall {
    method: ConsoleMethodName
    args: unknown[]
}

export interface ExpectedConsoleCallTracker {
    getCalls(expectationId: string): MatchedConsoleCall[]
    getCallCount(expectationId: string): number
    assertExpectedCalls(): void
    restore(): void
}

interface NormalizedExpectedConsoleCall extends ExpectedConsoleCall {
    id: string
    method: ConsoleMethodName
}

interface ConsoleTrackerState {
    expectations: NormalizedExpectedConsoleCall[]
    matchingCallsByExpectationId: Map<string, MatchedConsoleCall[]>
}

interface UnexpectedConsoleCall {
    method: ConsoleMethodName
    args: unknown[]
}

type GlobalWithExpectedConsoleState = typeof globalThis & {
    __memexExpectedConsoleState?: {
        installed: boolean
        trackers: ConsoleTrackerState[]
        unexpectedCalls: UnexpectedConsoleCall[]
    }
}

const ORIGINAL_CONSOLE_METHODS: Record<
    ConsoleMethodName,
    (...args: unknown[]) => void
> = {
    error: globalThis.console.error.bind(globalThis.console),
    warn: globalThis.console.warn.bind(globalThis.console),
    log: globalThis.console.log.bind(globalThis.console),
    info: globalThis.console.info.bind(globalThis.console),
    debug: globalThis.console.debug.bind(globalThis.console),
    trace: globalThis.console.trace.bind(globalThis.console),
}

function getGlobalExpectedConsoleState() {
    const globalWithState = globalThis as GlobalWithExpectedConsoleState

    if (!globalWithState.__memexExpectedConsoleState) {
        globalWithState.__memexExpectedConsoleState = {
            installed: false,
            trackers: [],
            unexpectedCalls: [],
        }
    }

    return globalWithState.__memexExpectedConsoleState
}

function normalizeExpectation(
    expectation: ExpectedConsoleCall,
    index: number,
): NormalizedExpectedConsoleCall {
    return {
        ...expectation,
        id: expectation.id ?? `expected-console-call-${index + 1}`,
        method: expectation.method ?? 'error',
    }
}

export function normalizeConsoleArgs(args: unknown[]): string {
    return args
        .map((arg) => {
            if (typeof arg === 'string') {
                return arg
            }

            if (arg instanceof Error) {
                return arg.stack ?? arg.message
            }

            try {
                return JSON.stringify(arg)
            } catch {
                return String(arg)
            }
        })
        .join(' ')
}

function matchesExpectedConsoleCall(
    expectation: NormalizedExpectedConsoleCall,
    args: unknown[],
): boolean {
    const message = normalizeConsoleArgs(args)

    if (
        expectation.messageExact != null &&
        message !== expectation.messageExact
    ) {
        return false
    }
    if (
        expectation.messageIncludes != null &&
        !message.includes(expectation.messageIncludes)
    ) {
        return false
    }
    if (
        expectation.messageStartsWith != null &&
        !message.startsWith(expectation.messageStartsWith)
    ) {
        return false
    }
    if (
        expectation.messageMatches != null &&
        !new RegExp(expectation.messageMatches).test(message)
    ) {
        return false
    }
    if (expectation.argsMatch != null && !expectation.argsMatch(args)) {
        return false
    }

    return true
}

function tryHandleExpectedConsoleCall(params: {
    method: ConsoleMethodName
    args: unknown[]
}): boolean {
    const state = getGlobalExpectedConsoleState()

    for (let i = state.trackers.length - 1; i >= 0; i--) {
        const tracker = state.trackers[i]
        const matchingExpectation = tracker.expectations.find(
            (expectation) =>
                expectation.method === params.method &&
                matchesExpectedConsoleCall(expectation, params.args),
        )

        if (!matchingExpectation) {
            continue
        }

        const calls =
            tracker.matchingCallsByExpectationId.get(matchingExpectation.id) ??
            []
        calls.push({
            method: params.method,
            args: params.args,
        })
        tracker.matchingCallsByExpectationId.set(matchingExpectation.id, calls)
        return true
    }

    return false
}

function formatExpectation(expectation: NormalizedExpectedConsoleCall): string {
    return JSON.stringify(
        {
            id: expectation.id,
            method: expectation.method,
            messageExact: expectation.messageExact,
            messageIncludes: expectation.messageIncludes,
            messageStartsWith: expectation.messageStartsWith,
            messageMatches: expectation.messageMatches?.toString(),
            minCalls: expectation.minCalls,
            maxCalls: expectation.maxCalls,
        },
        null,
        2,
    )
}

function assertExpectationHasMatcher(
    expectation: NormalizedExpectedConsoleCall,
): void {
    if (
        expectation.messageExact == null &&
        expectation.messageIncludes == null &&
        expectation.messageStartsWith == null &&
        expectation.messageMatches == null &&
        expectation.argsMatch == null
    ) {
        throw new Error(
            `Expected console matcher "${expectation.id}" must define at least one matcher field`,
        )
    }
}

export function installGlobalConsoleSuppression(): void {
    const state = getGlobalExpectedConsoleState()

    if (state.installed) {
        return
    }

    for (const method of Object.keys(
        ORIGINAL_CONSOLE_METHODS,
    ) as Array<ConsoleMethodName>) {
        globalThis.console[method] = (...args: unknown[]) => {
            if (tryHandleExpectedConsoleCall({ method, args })) {
                return
            }

            state.unexpectedCalls.push({ method, args })
        }
    }

    state.installed = true
}

export function resetExpectedConsoleTestState(): void {
    const state = getGlobalExpectedConsoleState()
    state.trackers = []
    state.unexpectedCalls = []
}

export function assertNoUnexpectedConsoleCalls(): void {
    const state = getGlobalExpectedConsoleState()

    if (state.unexpectedCalls.length === 0) {
        return
    }

    const formattedCalls = state.unexpectedCalls
        .map((call, index) => {
            return `${index + 1}. console.${call.method}: ${normalizeConsoleArgs(
                call.args,
            )}`
        })
        .join('\n')

    throw new Error(
        `Unexpected console output detected during test.\n${formattedCalls}`,
    )
}

export function installExpectedConsoleCallTracker(
    expectationsInput: readonly ExpectedConsoleCall[],
): ExpectedConsoleCallTracker {
    const expectations = expectationsInput.map(normalizeExpectation)
    expectations.forEach(assertExpectationHasMatcher)

    const trackerState: ConsoleTrackerState = {
        expectations,
        matchingCallsByExpectationId: new Map(
            expectations.map((expectation) => [expectation.id, []]),
        ),
    }
    const state = getGlobalExpectedConsoleState()
    state.trackers.push(trackerState)

    const assertExpectedCalls = () => {
        for (const expectation of expectations) {
            const calls =
                trackerState.matchingCallsByExpectationId.get(expectation.id)
                    ?.length ?? 0
            const minCalls = expectation.minCalls ?? 1

            if (calls < minCalls) {
                throw new Error(
                    `Expected console matcher "${expectation.id}" matched ${calls} call(s), expected at least ${minCalls}.\n${formatExpectation(expectation)}`,
                )
            }

            if (expectation.maxCalls != null && calls > expectation.maxCalls) {
                throw new Error(
                    `Expected console matcher "${expectation.id}" matched ${calls} call(s), expected at most ${expectation.maxCalls}.\n${formatExpectation(expectation)}`,
                )
            }
        }
    }

    return {
        getCalls(expectationId: string): MatchedConsoleCall[] {
            return [
                ...(trackerState.matchingCallsByExpectationId.get(
                    expectationId,
                ) ?? []),
            ]
        },
        getCallCount(expectationId: string): number {
            return (
                trackerState.matchingCallsByExpectationId.get(expectationId)
                    ?.length ?? 0
            )
        },
        assertExpectedCalls,
        restore() {
            const trackerIndex = state.trackers.indexOf(trackerState)
            if (trackerIndex !== -1) {
                state.trackers.splice(trackerIndex, 1)
            }
        },
    }
}

export async function withExpectedConsoleCalls<T>(params: {
    expectations: readonly ExpectedConsoleCall[]
    run: () => Promise<T> | T
}): Promise<T> {
    const tracker = installExpectedConsoleCallTracker(params.expectations)

    try {
        const result = await params.run()
        tracker.assertExpectedCalls()
        return result
    } finally {
        tracker.restore()
    }
}
