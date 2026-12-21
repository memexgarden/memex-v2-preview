import { Deferred, Effect } from 'effect'
import type { HighlightElement } from '../highlighter'
import type { HighlightAnchoringGlobalLogicPluginDependencies } from './index'

type Annotations =
    HighlightAnchoringGlobalLogicPluginDependencies['annotations']
type RenderInput = Parameters<Annotations['renderHighlights']>[0][number]
type Anchors = Map<string, HighlightElement[]>

function anchorKey(input: RenderInput): string {
    return JSON.stringify([
        input.selector_type,
        input.target_id,
        ...('quote' in input ? [input.quote] : []),
        ...(input.selector_type === 'text_selector'
            ? [input.start, input.end, input.prefix, input.suffix]
            : []),
    ])
}

type PendingRender = Deferred.Deferred<void, unknown>

interface PageHighlight {
    key: string
    color: string
    users: string
    pending?: PendingRender
}

export class PageHighlights {
    private readonly entries = new Map<string, PageHighlight>()

    clear(): void {
        this.entries.clear()
    }

    remove(id: string): void {
        this.entries.delete(id)
    }

    setColor(id: string, color: string): void {
        const entry = this.entries.get(id)
        if (entry) entry.color = color
    }

    update({
        inputs,
        replaceAll,
        annotations,
        read,
        publish,
        signal,
    }: {
        inputs: RenderInput[]
        replaceAll: boolean
        annotations: Annotations
        read: () => Anchors
        publish: (anchors: Anchors) => void
        signal: AbortSignal
    }): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const existing = read()
            const removed = new Set<string>()
            if (replaceAll) {
                const visible = new Set(inputs.map(({ id }) => id))
                for (const id of this.entries.keys()) {
                    if (!visible.has(id)) this.remove(id)
                }
                for (const id of existing.keys()) {
                    if (!visible.has(id)) removed.add(id)
                }
            }

            const batch = new Map<string, PageHighlight>()
            const waiting = new Set<PendingRender>()
            const changed: RenderInput[] = []
            for (const input of inputs) {
                const { id, colorValue } = input
                const key = anchorKey(input)
                const users = JSON.stringify(input.hoverUsers ?? [])
                const previous = this.entries.get(id)
                const nodes = existing.get(id)
                if (
                    previous?.key === key &&
                    previous.users === users &&
                    previous.pending
                ) {
                    previous.color = colorValue
                    waiting.add(previous.pending)
                    continue
                }
                const entry: PageHighlight = { key, color: colorValue, users }
                this.entries.set(id, entry)
                const reusable =
                    replaceAll &&
                    nodes?.length &&
                    nodes.every((node) => node.isConnected) &&
                    (!previous || previous.key === key)
                if (reusable) {
                    if (previous?.color !== colorValue) {
                        annotations.refreshHighlightColor(nodes, colorValue)
                    }
                    if ((previous?.users ?? '[]') === users) continue
                } else if (nodes) {
                    removed.add(id)
                }
                batch.set(id, entry)
                changed.push({
                    ...input,
                    existingHighlights: reusable ? nodes : undefined,
                    isCurrent: () =>
                        !signal.aborted && this.entries.get(id) === entry,
                })
            }
            if (removed.size) {
                const kept = new Map(existing)
                for (const id of removed) {
                    annotations.removeHighlights(kept.get(id) ?? [])
                    kept.delete(id)
                }
                publish(kept)
            }
            if (!changed.length) {
                if (waiting.size) {
                    yield* Effect.all(
                        [...waiting].map((deferred) =>
                            Deferred.await(deferred),
                        ),
                        { concurrency: 'unbounded', discard: true },
                    )
                }
                return
            }

            const pending = yield* Deferred.make<void, unknown>()
            for (const entry of batch.values()) entry.pending = pending

            yield* Effect.onExit(
                Effect.gen({ self: this }, function* () {
                    const rendered =
                        yield* annotations.renderHighlights(changed)
                    const next = new Map(read())
                    let added = false
                    for (const input of changed) {
                        const { id } = input
                        const nodes = rendered.get(id)
                        if (!nodes?.length) continue
                        const entry = batch.get(id)
                        // Navigation, deletion or a changed range can supersede an
                        // asynchronous anchor before its DOM nodes are returned.
                        if (
                            signal.aborted ||
                            !entry ||
                            this.entries.get(id) !== entry
                        ) {
                            annotations.removeHighlights(nodes)
                            continue
                        }
                        if (entry.color !== input.colorValue) {
                            annotations.refreshHighlightColor(
                                nodes,
                                entry.color,
                            )
                        }
                        next.set(id, nodes)
                        added = true
                    }
                    if (added) publish(next)
                }),
                (exit) =>
                    Effect.sync(() => {
                        for (const entry of batch.values()) {
                            entry.pending = undefined
                        }
                    }).pipe(Effect.andThen(Deferred.done(pending, exit))),
            )

            if (waiting.size) {
                yield* Effect.all(
                    [...waiting].map((deferred) => Deferred.await(deferred)),
                    { concurrency: 'unbounded', discard: true },
                )
            }
        })
    }
}
