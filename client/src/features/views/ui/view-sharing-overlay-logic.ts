import { Logic } from '@app/common/features/core/logic/logic'

export class ViewSharingOverlayLogic extends Logic<
    Record<string, never>,
    { accessModeOpen: boolean }
> {
    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { accessModeOpen: false } })
    }
    setAccessModeOpen = (accessModeOpen: boolean): void =>
        this.setState({ accessModeOpen })

    changeAccessModeOpen = <Details>(
        open: boolean,
        details: Details,
        overlayOpenChange: (open: boolean, details: Details) => void,
    ): void => {
        if (open) this.setAccessModeOpen(true)
        else overlayOpenChange(open, details)
    }

    selectAccessMode = (
        value: string | number | null,
        onAccessModeChange: (
            accessMode: 'public_link' | 'public_link_contribute',
        ) => void,
    ): void => {
        if (value === null) return
        onAccessModeChange(
            value === 'public_link_contribute'
                ? 'public_link_contribute'
                : 'public_link',
        )
    }
}
