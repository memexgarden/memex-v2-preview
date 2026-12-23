import type { FC, ReactNode } from "react";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import type { ThemeProviderProps } from "@/features/ui-theme/types";
import type { IconUrls } from "@/features/core/ui/icons-context";

type MemexThemeProviderProps = Omit<ThemeProviderProps, "icons"> & {
  children?: ReactNode;
  iconsService: { getAllIconURLs(): IconUrls };
};

export const MemexThemeProvider: FC<MemexThemeProviderProps> = ({
  children,
  iconsService,
  ...themeProps
}) => {
  const icons = iconsService.getAllIconURLs();

  return (
    <ThemeProvider {...themeProps} icons={icons}>
      {children}
    </ThemeProvider>
  );
};
