import type { CssVariableTarget, ThemeType } from './types'

/** Applies mode to an owned document or injected UI host. */
export function applyThemeModeToTarget(
    theme: ThemeType,
    target: NonNullable<CssVariableTarget>,
): void {
    const element =
        'documentElement' in target
            ? target.documentElement
            : 'host' in target
              ? (target.host as HTMLElement)
              : target
    element.dataset.memexTheme = theme
    element.classList.toggle('dark', theme === 'dark')
    element.style.colorScheme = theme
}
