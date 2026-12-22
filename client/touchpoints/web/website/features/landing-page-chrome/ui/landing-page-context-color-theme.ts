import type { ThemeType } from "@/features/ui-theme/types";
import {
  useLogicState,
  type LogicStateStore,
} from "@app/common/features/core/logic/use-logic-state";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

type ContextThemeState = { colorTheme?: ThemeType };

const noContextTheme: LogicStateStore<ContextThemeState> = {
  state: {},
  subscribe: () => () => undefined,
};

export function useContextColorTheme(
  context: ExtUIContextType | null,
): ThemeType | undefined {
  const globalLogic = context?.globalLogic;
  const { colorTheme } = useLogicState<ContextThemeState>(
    typeof globalLogic?.subscribe === "function" ? globalLogic : noContextTheme,
  );
  return colorTheme === "light" || colorTheme === "dark"
    ? colorTheme
    : undefined;
}
