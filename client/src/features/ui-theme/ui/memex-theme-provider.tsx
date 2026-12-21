import type { FC, ReactNode } from 'react'
import { ThemeProvider } from '@/features/ui-theme/provider'
import type { ThemeProviderProps } from '@/features/ui-theme/types'
import type { IconsServiceInterface } from '@/features/icons/types'

type MemexThemeProviderProps = Omit<ThemeProviderProps, 'icons'> & {
    children?: ReactNode
    iconsService: IconsServiceInterface
}

export const MemexThemeProvider: FC<MemexThemeProviderProps> = ({
    children,
    iconsService,
    ...themeProps
}) => {
    const icons = iconsService.getAllIconURLs()

    return (
        <ThemeProvider {...themeProps} icons={icons}>
            {children}
        </ThemeProvider>
    )
}
