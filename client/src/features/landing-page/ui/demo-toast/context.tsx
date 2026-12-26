import { createContext, useContext, type FC, type ReactNode } from "react";
import type { LandingDemoToastConfig } from "../../utils/demo-toast";

const LandingDemoToastContext = createContext<LandingDemoToastConfig | null>(
  null,
);

export const LandingDemoToastProvider: FC<{
  value: LandingDemoToastConfig | null;
  children: ReactNode;
}> = ({ value, children }) => (
  <LandingDemoToastContext.Provider value={value}>
    {children}
  </LandingDemoToastContext.Provider>
);

export function useLandingDemoToastConfig(): LandingDemoToastConfig | null {
  return useContext(LandingDemoToastContext);
}
