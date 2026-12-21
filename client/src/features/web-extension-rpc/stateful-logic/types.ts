import type { EventEmitter } from '@app/common/features/core/events/event-emitter'

export interface RemotelyCallableInterface<EventType> {
    events: EventEmitter<EventType>
}

export interface LogicWithRPCInterface<
    EventType,
    RemoteInterface extends RemotelyCallableInterface<EventType>,
> {
    remoteInterface: RemoteInterface
}
