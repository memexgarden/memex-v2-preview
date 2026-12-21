import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";

/**
 * How a local Logic depends on global state: it reads the state, subscribes,
 * listens to events, and calls the load and write methods in `Methods`. It can
 * reach no other method of the plugin. A write method changes the state at
 * once, sends the request, and corrects the state when the request fails.
 */
export type GlobalReader<
  State extends object,
  Event,
  Methods extends object = Record<never, never>,
> = LogicStateStore<State> & {
  readonly events: Pick<EventEmitter<Event>, "listen">;
} & Readonly<Methods>;

interface ReadablePlugin<
  State extends object,
  Event,
> extends LogicStateStore<State> {
  readonly events: Pick<EventEmitter<Event>, "listen">;
}

/**
 * Returns a new frozen object with only the reader's members. Without it, a
 * cast could give a local Logic the whole plugin.
 */
export function createReader<
  State extends object,
  Event,
  Methods extends object = Record<never, never>,
>(
  plugin: ReadablePlugin<State, Event>,
  methods?: Methods,
): GlobalReader<State, Event, Methods> {
  const reader = {
    ...methods,
    get state() {
      return plugin.state;
    },
    subscribe: (listener: () => void) => plugin.subscribe(listener),
    events: Object.freeze({
      listen: (listener: Parameters<typeof plugin.events.listen>[0]) =>
        plugin.events.listen(listener),
    }),
  };
  return Object.freeze(reader) as GlobalReader<State, Event, Methods>;
}
