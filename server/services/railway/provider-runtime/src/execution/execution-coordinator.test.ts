import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type {
    AiExecution,
    AiExecutionEvent,
    AiExecutionEventPayload,
    AiExecutionRequest,
    AiExecutionSessionBinding,
} from '../types'
import { ProviderAdapterRegistry } from '../adapters/adapter-registry'
import { ClaudeCodeAdapter } from '../adapters/claude-code-adapter'
import {
    CodexAppServerAdapter,
    CodexProtocolSession,
} from '../adapters/codex-app-server-adapter'
import type { ProviderProcessAdapter } from '../adapters/provider-runtime-adapter'
import type {
    RuntimeOutputLine,
    RuntimeProcessExit,
    RuntimeProcessHandle,
} from './process-executor'
import type { ProviderProcessRunner } from './provider-process-runner'
import type { ExecutionWorkspaceManager } from './workspace-manager'
import type { NativeStateHomeManager } from '../state/native-state-home'
import type { SubscriptionCredentialOwner } from '../auth/subscription-credential-logic'
import type {
    AiRuntimeConnectionCredential,
    AiRuntimeStorage,
} from '../storage/ai-runtime-storage'
import { DurableEventPublisher } from '../events/append-only-event-publisher'
import { ExecutionCoordinator } from './execution-coordinator'

// Captured from local e2e runs: a real request with its seven source packets,
// the answer the citation validator rejected, and a valid answer to the same
// question about the same page.
const capture = JSON.parse(
    readFileSync(
        new URL('./__fixtures__/citation-repair-capture.json', import.meta.url),
        'utf8',
    ),
) as {
    request: AiExecutionRequest
    rejectedAnswer: string
    validAnswer: string
}

type Frame = Record<string, unknown>

/**
 * Real provider stdout recorded on this Mac through Memex's own protocol
 * session. `note` in each file names the CLI version, model and command.
 */
function loadProviderCapture(name: string) {
    return JSON.parse(
        readFileSync(
            new URL(`./__fixtures__/${name}`, import.meta.url),
            'utf8',
        ),
    ) as { input: string; frames: Frame[] }
}
type TurnScript = (turn: FakeCodexProcess, turnId: string) => void

/** Plays the Codex app-server side of a run, one script per turn. */
class FakeCodexProcess implements RuntimeProcessHandle {
    readonly written: Frame[] = []
    private readonly queue: RuntimeOutputLine[] = []
    private notify?: () => void
    private ended = false
    private turnCount = 0
    private exitResolve!: (exit: RuntimeProcessExit) => void
    private readonly exited = new Promise<RuntimeProcessExit>((resolve) => {
        this.exitResolve = resolve
    })
    holdTurnResponse = false
    private heldTurn?: () => void

    constructor(private readonly turns: TurnScript[]) {
        this.emit({ id: 'initialize', result: {} })
    }

    readonly output: AsyncIterable<RuntimeOutputLine> = {
        [Symbol.asyncIterator]: () => ({
            next: async () => {
                while (this.queue.length === 0 && !this.ended) {
                    await new Promise<void>((resolve) => {
                        this.notify = resolve
                    })
                }
                const value = this.queue.shift()
                return value
                    ? { value, done: false }
                    : { value: undefined, done: true }
            },
        }),
    }

    emit(frame: Frame): void {
        this.queue.push({ channel: 'stdout', line: JSON.stringify(frame) })
        this.notify?.()
    }

    write(message: unknown): void {
        const frame = message as Frame
        this.written.push(frame)
        if (frame.id === 'thread') {
            this.emit({ id: 'thread', result: { thread: { id: 'thread-1' } } })
        }
        if (frame.method === 'turn/start') {
            this.turnCount += 1
            const turnId = `turn-${this.turnCount}`
            const script = this.turns[this.turnCount - 1]
            const respond = () => {
                this.emit({ id: 'turn', result: { turn: { id: turnId } } })
                script?.(this, turnId)
            }
            if (this.holdTurnResponse) this.heldTurn = respond
            else respond()
        }
        if (frame.method === 'turn/interrupt') {
            this.emit({
                method: 'turn/completed',
                params: { turn: { id: 'turn-1', status: 'interrupted' } },
            })
        }
    }

    releaseTurnResponse(): void {
        this.holdTurnResponse = false
        this.heldTurn?.()
    }

    writeInput(): void {}

    cancel(): void {
        if (this.ended) return
        this.ended = true
        this.notify?.()
        this.exitResolve({ code: 143, signal: 'SIGTERM', timedOut: false })
    }

    wait(): Promise<RuntimeProcessExit> {
        return this.exited
    }

    turnStarts(): Frame[] {
        return this.written.filter((frame) => frame.method === 'turn/start')
    }
}

function answer(process: FakeCodexProcess, text: string): void {
    const item = {
        id: `answer-${process.turnStarts().length}`,
        type: 'agentMessage',
        phase: 'final_answer',
        text,
    }
    process.emit({ method: 'item/started', params: { item } })
    process.emit({ method: 'item/completed', params: { item } })
}

function completeTurn(process: FakeCodexProcess, turnId: string): void {
    process.emit({
        method: 'turn/completed',
        params: { turn: { id: turnId, status: 'completed' } },
    })
}

/** Replays captured provider stdout, optionally holding before one frame. */
class FakeReplayProcess implements RuntimeProcessHandle {
    readonly written: unknown[] = []
    private readonly queue: RuntimeOutputLine[] = []
    private notify?: () => void
    private ended = false
    private exitResolve!: (exit: RuntimeProcessExit) => void
    private readonly exited = new Promise<RuntimeProcessExit>((resolve) => {
        this.exitResolve = resolve
    })

    constructor(
        private readonly frames: Frame[],
        private holdBefore = frames.length,
    ) {
        this.emitUpTo(this.holdBefore)
    }

    readonly output: AsyncIterable<RuntimeOutputLine> = {
        [Symbol.asyncIterator]: () => ({
            next: async () => {
                while (this.queue.length === 0 && !this.ended) {
                    await new Promise<void>((resolve) => {
                        this.notify = resolve
                    })
                }
                const value = this.queue.shift()
                return value
                    ? { value, done: false }
                    : { value: undefined, done: true }
            },
        }),
    }

    private emitted = 0
    private emitUpTo(end: number): void {
        for (; this.emitted < end; this.emitted += 1) {
            this.queue.push({
                channel: 'stdout',
                line: JSON.stringify(this.frames[this.emitted]),
            })
        }
        this.notify?.()
    }

    /** Emits the held frame and everything after it. */
    release(): void {
        this.holdBefore = this.frames.length
        this.emitUpTo(this.frames.length)
    }

    write(message: unknown): void {
        this.written.push(message)
    }

    writeInput(): void {}

    cancel(): void {
        if (this.ended) return
        this.ended = true
        this.notify?.()
        this.exitResolve({ code: 143, signal: 'SIGTERM', timedOut: false })
    }

    wait(): Promise<RuntimeProcessExit> {
        return this.exited
    }
}

type LiveEvent = AiExecutionEvent

function joinDeltas(events: LiveEvent[]): string {
    return events
        .flatMap((event) =>
            event.type === 'message_delta' ? [event.text] : [],
        )
        .join('')
}

function completedText(events: LiveEvent[]): string | undefined {
    const completed = events.find((event) => event.type === 'message_completed')
    return completed?.type === 'message_completed' ? completed.text : undefined
}

function payloadOf(event: LiveEvent): AiExecutionEventPayload {
    const {
        version: _version,
        id: _id,
        executionId: _executionId,
        sequence: _sequence,
        occurredAt: _occurredAt,
        provider: _provider,
        ...payload
    } = event
    return payload as AiExecutionEventPayload
}

const directories: string[] = []
afterEach(async () => {
    await Promise.all(
        directories
            .splice(0)
            .map((directory) =>
                rm(directory, { recursive: true, force: true }),
            ),
    )
})

async function runScenario<
    P extends RuntimeProcessHandle = FakeCodexProcess,
>(params: {
    turns?: TurnScript[]
    holdTurnResponse?: boolean
    /** A real adapter and a replay of its captured output. */
    replay?: { adapter: ProviderProcessAdapter; process: P; input: string }
    whileRunning?: (context: {
        coordinator: ExecutionCoordinator
        process: P
        execution: AiExecution
        live: LiveEvent[]
    }) => Promise<void>
}) {
    const directory = await mkdtemp(path.join(tmpdir(), 'coordinator-test-'))
    directories.push(directory)
    const request: AiExecutionRequest = params.replay
        ? {
              ...capture.request,
              input: { type: 'text', text: params.replay.input },
          }
        : capture.request
    const statuses: { status: string; error?: { code: string } }[] = []
    // What the publisher stores, in storage order.
    const persisted: AiExecutionEventPayload[] = []
    const storage = new Proxy(
        {
            // The credential comes back from the lease call and is decrypted
            // in process, so this is the one synchronous storage call.
            decryptConnectionCredential: () => connectionCredential,
        },
        {
            get: (target, name) =>
                name === 'decryptConnectionCredential'
                    ? target[name]
                    : async (arg: Record<string, unknown>) => {
                          if (name === 'updateExecution') {
                              statuses.push({
                                  status: String(arg.status),
                                  error: arg.error as
                                      | { code: string }
                                      | undefined,
                              })
                          }
                          // The connection stays authorized for the whole run.
                          if (name === 'getAuthorizedConnectionOwners') {
                              return new Map([
                                  [request.connectionId, request.userId],
                              ])
                          }
                          if (name === 'issueMcpToken') return 'test-token'
                          if (name === 'appendEvent') {
                              const payload =
                                  arg.payload as AiExecutionEventPayload
                              const execution = arg.execution as AiExecution
                              persisted.push(payload)
                              return {
                                  version: 1,
                                  id: `event-${persisted.length}`,
                                  executionId: execution.id,
                                  sequence: persisted.length,
                                  occurredAt: new Date().toISOString(),
                                  provider: execution.provider,
                                  ...payload,
                              } satisfies AiExecutionEvent
                          }
                          return undefined
                      },
        },
    ) as AiRuntimeStorage
    const events = new DurableEventPublisher(storage)
    // What clients receive live, in delivery order.
    const live: LiveEvent[] = []
    events.subscribe(request.executionId, (event) => live.push(event))
    const process = (params.replay?.process ??
        new FakeCodexProcess(params.turns ?? [])) as P
    if (process instanceof FakeCodexProcess) {
        process.holdTurnResponse = params.holdTurnResponse === true
    }
    let started!: () => void
    const processStarted = new Promise<void>((resolve) => {
        started = resolve
    })
    const processes = {
        start: async () => {
            started()
            return process
        },
    } as unknown as ProviderProcessRunner
    const stateHomes = {
        acquire: async () => ({
            path: directory,
            capture: async (generation: number) => ({
                objectPath: 'checkpoint',
                checksum: 'checksum',
                generation,
            }),
            dispose: async () => undefined,
        }),
    } as unknown as NativeStateHomeManager
    const workspaces = {
        acquire: async () => ({
            path: directory,
            dispose: async () => undefined,
        }),
    } as unknown as ExecutionWorkspaceManager
    const capabilities = {
        supportsSessionResume: false,
        supportsShell: false,
        supportsFilesystem: false,
    } as AiExecution['capabilities']
    const adapter: ProviderProcessAdapter = params.replay?.adapter ?? {
        provider: 'codex',
        capabilities,
        createSession: (context) => new CodexProtocolSession(context),
    }
    const provider = adapter.provider
    const coordinator = new ExecutionCoordinator(
        storage,
        new ProviderAdapterRegistry([adapter]),
        processes,
        stateHomes,
        workspaces,
        events,
        'http://127.0.0.1:9/mcp-server',
        {} as SubscriptionCredentialOwner,
    )
    const now = new Date().toISOString()
    const execution: AiExecution = {
        id: request.executionId,
        userId: request.userId,
        connectionId: request.connectionId,
        provider,
        taskKind: request.taskKind,
        status: 'queued',
        request,
        capabilities,
        lastEventSequence: 0,
        createdAt: now,
        updatedAt: now,
    }
    const session = {
        id: 'session-1',
        userId: request.userId,
        connectionId: request.connectionId,
        provider,
        stateMode: 'native_home',
        stateGeneration: 0,
        workspaceId: 'workspace-1',
        runtimeVersion: 'test',
        adapterVersion: 'test',
        capabilities,
        createdAt: now,
        updatedAt: now,
    } as AiExecutionSessionBinding
    const connectionCredential = {
        connection: {
            id: request.connectionId,
            userId: request.userId,
            provider,
            authMode: 'api_key',
            status: 'connected',
            capabilities,
        },
        credential: 'test-key',
        credentialVersion: 1,
    } as AiRuntimeConnectionCredential
    const running = coordinator['run'](
        { execution, session, authority: new AbortController() },
        async () => undefined,
        () => undefined,
    )
    await processStarted
    await params.whileRunning?.({ coordinator, process, execution, live })
    await running
    return { statuses, process, live, persisted }
}

describe('ExecutionCoordinator', () => {
    it('keeps citations the model put before their sentence punctuation, without a repair turn', async () => {
        // The captured answer that the old placement rule rejected: its
        // markers come before the full stop ("…outcome{{ref-6}}.") but each
        // names a registered source.
        const { statuses, process, live } = await runScenario({
            turns: [
                (turn, turnId) => {
                    answer(turn, capture.rejectedAnswer)
                    completeTurn(turn, turnId)
                },
            ],
        })
        expect(process.turnStarts()).toHaveLength(1)
        expect(statuses.at(-1)?.status).toBe('completed')
        const markerCount =
            capture.rejectedAnswer.match(/\{\{ref-\d+\}\}/g)?.length ?? 0
        expect(markerCount).toBeGreaterThan(0)
        expect(live.filter((event) => event.type === 'citation')).toHaveLength(
            markerCount,
        )
        expect(joinDeltas(live)).not.toContain('{{ref-')
    })

    it('completes the valid captured answer with every citation kept', async () => {
        const { statuses, process, live } = await runScenario({
            turns: [
                (turn, turnId) => {
                    answer(turn, capture.validAnswer)
                    completeTurn(turn, turnId)
                },
            ],
        })
        expect(process.turnStarts()).toHaveLength(1)
        expect(statuses.at(-1)?.status).toBe('completed')
        expect(live.filter((event) => event.type === 'citation')).toHaveLength(
            capture.validAnswer.match(/\{\{ref-\d+\}\}/g)?.length ?? 0,
        )
    })

    it('hands a failed Memex tool result back to the model', async () => {
        const { statuses } = await runScenario({
            turns: [
                (turn, turnId) => {
                    const call = {
                        id: 'tool-1',
                        type: 'mcpToolCall',
                        server: 'memex',
                        tool: 'read_action',
                    }
                    turn.emit({
                        method: 'item/started',
                        params: { item: { ...call, status: 'inProgress' } },
                    })
                    turn.emit({
                        method: 'item/completed',
                        params: {
                            item: {
                                ...call,
                                status: 'failed',
                                error: {
                                    message:
                                        'library.multi_search requires between 2 and 6 queries per iteration',
                                },
                            },
                        },
                    })
                    answer(turn, capture.validAnswer)
                    completeTurn(turn, turnId)
                },
            ],
        })
        expect(statuses.at(-1)?.status).toBe('completed')
    })

    it('stores a stopped run as cancelled', async () => {
        const { statuses } = await runScenario({
            turns: [() => undefined],
            whileRunning: async ({ coordinator, process, execution }) => {
                await expect.poll(() => process.turnStarts().length).toBe(1)
                await coordinator.cancel(execution.userId, execution.id)
            },
        })
        expect(statuses.at(-1)?.status).toBe('cancelled')
    })

    it('interrupts the turn once it starts when Stop came before its id', async () => {
        const { statuses, process } = await runScenario({
            holdTurnResponse: true,
            turns: [() => undefined],
            whileRunning: async ({ coordinator, process, execution }) => {
                await expect.poll(() => process.turnStarts().length).toBe(1)
                await coordinator.cancel(execution.userId, execution.id)
                process.releaseTurnResponse()
            },
        })
        expect(
            process.written.some((frame) => frame.method === 'turn/interrupt'),
        ).toBe(true)
        expect(statuses.at(-1)?.status).toBe('cancelled')
    })

    it('streams a Claude answer before its result frame arrives', async () => {
        const fixture = loadProviderCapture('claude-plain-answer-capture.json')
        const resultFrame = fixture.frames.findIndex(
            (frame) => frame.type === 'result',
        )
        const { statuses, live, persisted } = await runScenario({
            replay: {
                adapter: new ClaudeCodeAdapter('claude'),
                process: new FakeReplayProcess(fixture.frames, resultFrame),
                input: fixture.input,
            },
            whileRunning: async ({ process, live }) => {
                // The result frame is held back until text has streamed.
                await expect
                    .poll(() => live.some((e) => e.type === 'message_delta'))
                    .toBe(true)
                process.release()
            },
        })
        expect(statuses.at(-1)?.status).toBe('completed')
        expect(live.some((event) => event.type === 'message_reset')).toBe(false)
        expect(completedText(live)).toBeTruthy()
        expect(joinDeltas(live)).toBe(completedText(live))
        expect(persisted).toEqual(live.map(payloadOf))
    })

    it('clears Claude text that came before a tool call', async () => {
        const fixture = loadProviderCapture('claude-tool-call-capture.json')
        const preToolText = fixture.frames.flatMap((frame) => {
            const content = (frame.message as { content?: Frame[] })?.content
            return frame.type === 'assistant' && content?.[0]?.type === 'text'
                ? [content[0].text as string]
                : []
        })[0]
        const { statuses, live, persisted } = await runScenario({
            replay: {
                adapter: new ClaudeCodeAdapter('claude'),
                process: new FakeReplayProcess(fixture.frames),
                input: fixture.input,
            },
        })
        const reset = live.findIndex((event) => event.type === 'message_reset')
        const toolStarted = live.findIndex(
            (event) => event.type === 'tool_call_started',
        )
        expect(statuses.at(-1)?.status).toBe('completed')
        expect(reset).toBeGreaterThan(-1)
        expect(reset).toBeLessThan(toolStarted)
        expect(
            live.filter((event) => event.type === 'message_reset'),
        ).toHaveLength(1)
        expect(joinDeltas(live.slice(0, reset))).toBe(preToolText)
        expect(joinDeltas(live.slice(reset + 1))).toBe(completedText(live))
        expect(persisted).toEqual(live.map(payloadOf))
    })

    it('streams only the final answer from Codex and never resets it', async () => {
        const fixture = loadProviderCapture(
            'codex-commentary-web-search-capture.json',
        )
        const agentMessages = fixture.frames.flatMap((frame) => {
            const item = (frame.params as { item?: Frame } | undefined)?.item
            return frame.method === 'item/completed' &&
                item?.type === 'agentMessage'
                ? [item as { phase: string; text: string }]
                : []
        })
        const commentary = agentMessages.find(
            (item) => item.phase === 'commentary',
        )!
        const { statuses, live, persisted } = await runScenario({
            replay: {
                adapter: new CodexAppServerAdapter('codex'),
                process: new FakeReplayProcess(fixture.frames),
                input: fixture.input,
            },
        })
        expect(statuses.at(-1)?.status).toBe('completed')
        expect(live.some((event) => event.type === 'message_reset')).toBe(false)
        expect(live).toContainEqual(
            expect.objectContaining({
                type: 'activity',
                detail: commentary.text,
            }),
        )
        expect(joinDeltas(live)).not.toContain(commentary.text)
        expect(
            live
                .filter((event) => event.type === 'message_delta')
                .every((event) => event.phase === 'final_answer'),
        ).toBe(true)
        expect(joinDeltas(live)).toBe(completedText(live))
        expect(persisted).toEqual(live.map(payloadOf))
    })
})
