import { PointerSensor, type PointerSensorProps } from '@dnd-kit/core'

type ActivatorArgs = Parameters<
    (typeof PointerSensor.activators)[number]['handler']
>

/**
 * Menus opened from the header are portalled elsewhere in the DOM but still
 * bubble to the header through React, so the target must be inside the header
 * in the DOM too.
 */
const isHeaderEmptySpace = ({ target, currentTarget }: ActivatorArgs[0]) =>
    target instanceof Element &&
    currentTarget.contains(target) &&
    target.closest('button') == null

/**
 * Escape during a drag only cancels the drag. The global Escape stack listens
 * on the document in the capture phase and would close the panel first, so
 * this marks the key handled on the window before it gets there; dnd-kit's own
 * listener then still cancels the drag.
 */
const claimEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') event.preventDefault()
}

/** dnd-kit's pointer sensor, started only from the header's empty space, so that its buttons keep their clicks. */
export class FloatingSidebarHeaderSensor extends PointerSensor {
    static activators = PointerSensor.activators.map((activator) => ({
        ...activator,
        handler: (...args: ActivatorArgs) =>
            isHeaderEmptySpace(args[0]) && activator.handler(...args),
    }))

    constructor(props: PointerSensorProps) {
        window.addEventListener('keydown', claimEscape, true)
        const release = () =>
            window.removeEventListener('keydown', claimEscape, true)
        super({
            ...props,
            onAbort: (id) => {
                release()
                props.onAbort(id)
            },
            onCancel: () => {
                release()
                props.onCancel()
            },
            onEnd: () => {
                release()
                props.onEnd()
            },
        })
    }
}
