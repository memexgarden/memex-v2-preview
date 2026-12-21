export type Placement =
    | 'top'
    | 'top-start'
    | 'top-end'
    | 'bottom'
    | 'bottom-start'
    | 'bottom-end'
    | 'left'
    | 'left-start'
    | 'left-end'
    | 'right'
    | 'right-start'
    | 'right-end'
export type OverlayPlacement = Placement
export type Strategy = 'fixed' | 'absolute'

export function getOverlayPosition(placement: Placement) {
    const [side, alignment] = placement.split('-')
    return {
        side: side as 'top' | 'bottom' | 'left' | 'right',
        align: (alignment ?? 'center') as 'start' | 'center' | 'end',
    }
}
