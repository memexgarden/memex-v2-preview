import type { Unsubscribe } from "@app/common/features/core/events/event-emitter";

export interface ConnectionServiceInterface {
  listenOnline(listener: () => void): Unsubscribe;
}
