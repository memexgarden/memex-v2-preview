import { useLogic } from "@/features/core/logic/use-logic";
import { useGlobalReader } from "@/features/core/ui/global-logic-provider";
import type { AiSearchSetupProps } from "../../types";
import { AiSearchSetupDialog } from "./dialog";
import { AiSearchSetupLogic } from "./logic";

/** The AI search setup of a page that offers it, with the services of that page. */
export function AiSearchSetup({
  services,
  bgModules,
  ...inputs
}: AiSearchSetupProps) {
  const features = useGlobalReader("selfHostingFeatures");
  const { logic, state } = useLogic({
    LogicClass: AiSearchSetupLogic,
    deps: {
      auth: bgModules.auth,
      adminUpdate: services.adminUpdate,
      errorHandling: bgModules.errorHandling,
      features,
    },
    inputs,
  });
  return state.open ? <AiSearchSetupDialog logic={logic} /> : null;
}
