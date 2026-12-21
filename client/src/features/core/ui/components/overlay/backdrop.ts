interface BackdropPointerEvent {
    target: EventTarget | null
    currentTarget: EventTarget | null
}

interface BackdropClickEvent extends BackdropPointerEvent {
    nativeEvent: Event
}

/**
 * Dismisses an overlay on a click on its backdrop. The press has to start on
 * the backdrop element itself, so a drag that starts inside the popup and ends
 * on the backdrop does not dismiss. `useOverlay` exposes it as `backdropProps`;
 * spread those on the backdrop element.
 */
export class OverlayBackdrop {
    private pressStarted = false

    constructor(private readonly dismiss: (event: Event) => void) {}

    onPointerDownCapture = (event: BackdropPointerEvent): void => {
        this.pressStarted = event.target === event.currentTarget
    }

    onClick = (event: BackdropClickEvent): void => {
        const pressStarted = this.pressStarted
        this.pressStarted = false
        if (pressStarted && event.target === event.currentTarget)
            this.dismiss(event.nativeEvent)
    }
}
