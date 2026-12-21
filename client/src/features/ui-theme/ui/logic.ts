import { Logic } from '@app/common/features/core/logic/logic'
import type { ThemeType } from '../types'

export interface ThemeProviderInputs {
    defaultTheme: ThemeType
    theme: ThemeType | undefined
}

export class ThemeProviderLogic extends Logic<
    { initialInputs: ThemeProviderInputs },
    { isDark: boolean }
> {
    constructor(deps: { initialInputs: ThemeProviderInputs }) {
        const inputs = deps.initialInputs
        super({
            deps,
            initialState: { isDark: inputs.defaultTheme === 'dark' },
        })
    }

    protected onInputsChange(previous: ThemeProviderInputs): void {
        const { defaultTheme, theme } = this.currentInputs
        if (
            theme == null &&
            (previous.defaultTheme !== defaultTheme || previous.theme !== theme)
        ) {
            this.setTheme(defaultTheme)
        }
    }

    toggleTheme = (): void => {
        this.setState({ isDark: !this.state.isDark })
    }
    setTheme = (theme: ThemeType): void => {
        this.setState({ isDark: theme === 'dark' })
    }
}
