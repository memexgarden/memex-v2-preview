import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'

export interface ResultCardHoverControlsState {
    isHovered: boolean
    /** The card's hover-only controls have mounted. They stay mounted. */
    hasMountedControls: boolean
}

/**
 * Whether the pointer is over a card, and whether the card's hover-only
 * controls have mounted. It lives apart from the card's state, so a hover
 * renders only the parts that read it, not the card.
 */
export class ResultCardHoverControlsLogic extends LogicPlugin<
    Record<string, never>,
    ResultCardHoverControlsState
> {
    constructor(deps: Record<string, never>) {
        super({
            deps,
            initialState: { isHovered: false, hasMountedControls: false },
        })
    }

    /**
     * The first entry mounts the controls. The card's parts follow this state
     * through `useSyncExternalStore`, whose updates render before the browser
     * paints the hover.
     */
    setHovered = (isHovered: boolean): void => {
        this.setState(
            isHovered ? { isHovered, hasMountedControls: true } : { isHovered },
        )
    }

    /** Keyboard focus entered the card, so Tab can reach the controls. */
    mountControls = (): void => {
        this.setState({ hasMountedControls: true })
    }

    /**
     * The ref of controls that a state mounted without hover (keyboard
     * focus on the card, an open menu): they stay after that state ends.
     */
    keepControlsMounted = (element: HTMLElement | null): void => {
        if (element != null) {
            this.mountControls()
        }
    }
}
