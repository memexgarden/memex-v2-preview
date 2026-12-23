import { createContext, useContext } from "react";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import type {
  GlobalUILogic,
  GlobalUIState,
} from "~/features/global-ui-state/types";
import type { AppDependencies } from "~/features/core/types";

export const AppDependenciesContext = createContext<AppDependencies | null>(
  null,
);
export const GlobalLogicContext = createContext<GlobalUILogic | null>(null);

export interface AppContextType extends AppDependencies {
  globalLogic: GlobalUILogic;
  globalState: GlobalUIState;
}

export function useAppDependencies(): AppDependencies {
  const deps = useContext(AppDependenciesContext);
  if (!deps)
    throw new Error("useAppDependencies must be used within an AppProvider");
  return deps;
}

export function useAppContext(): AppContextType {
  const deps = useAppDependencies();
  const globalLogic = useContext(GlobalLogicContext);
  if (!globalLogic)
    throw new Error("useAppContext must be used within an AppProvider");
  const globalState = useLogicState(globalLogic);
  return { ...deps, globalLogic, globalState };
}
