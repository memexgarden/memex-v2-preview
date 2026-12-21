import {
    useEffect,
    createContext,
    useContext,
    useLayoutEffect,
    type FC,
    type ReactNode,
} from 'react'

import { applyThemeModeToTarget } from '../mode'

import type { ThemeStateContextType, ThemeProviderProps } from '../types'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { IconsContext } from '@/features/core/ui/icons-context'
import { ThemeProviderLogic } from './logic'
const ThemeStateContext = createContext<ThemeStateContextType | undefined>(
    undefined,
)
const ThemeContext = ThemeStateContext
const ThemeLogicContext = createContext<
    | {
          logic: ThemeProviderLogic
          themeProp: ThemeProviderProps['theme']
      }
    | undefined
>(undefined)
const useIsomorphicLayoutEffect =
    typeof window === 'undefined' ? useEffect : useLayoutEffect
const EMPTY_ICONS = {}
export const ThemeProvider: FC<
    ThemeProviderProps & { children?: ReactNode }
> = ({
    children,
    defaultTheme = 'dark',
    theme: themeProp,
    icons = EMPTY_ICONS,
    cssVariableTarget,
}) => {
    const { logic, state } = useLogic({
        LogicClass: ThemeProviderLogic,
        deps: {},
        inputs: { defaultTheme, theme: themeProp },
    })

    const isDark = themeProp != null ? themeProp === 'dark' : state.isDark
    // Effect: theme mode classes and CSS variables on the document or the given target element.
    useIsomorphicLayoutEffect(() => {
        if (typeof document === 'undefined') return
        applyThemeModeToTarget(
            isDark ? 'dark' : 'light',
            cssVariableTarget ?? document,
        )
    }, [cssVariableTarget, isDark])
    return (
        <ThemeLogicContext.Provider value={{ logic, themeProp }}>
            <IconsContext.Provider value={icons}>
                {children}
            </IconsContext.Provider>
        </ThemeLogicContext.Provider>
    )
}
export { ThemeContext, ThemeStateContext }
export function useThemeState(): ThemeStateContextType {
    const context = useContext(ThemeLogicContext)
    if (context == null)
        throw new Error('useThemeState must be used within a ThemeProvider')
    const state = useLogicState(context.logic)
    const isDark =
        context.themeProp != null ? context.themeProp === 'dark' : state.isDark
    return {
        theme: isDark ? 'dark' : 'light',
        isDark,
        setTheme: context.logic.setTheme,
        toggleTheme: context.logic.toggleTheme,
    }
}
export const useThemeContext = useThemeState
