import { Logic } from '@app/common/features/core/logic/logic'

export class LandingPageFooterLogic extends Logic<
    Record<string, never>,
    { footerThemeButtonElement: HTMLButtonElement | null }
> {
    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { footerThemeButtonElement: null } })
    }
    setFooterThemeButtonElement = (element: HTMLButtonElement | null): void =>
        this.setState({ footerThemeButtonElement: element })
}
