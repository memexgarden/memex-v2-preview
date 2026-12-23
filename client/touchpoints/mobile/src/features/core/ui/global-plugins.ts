import type { LogicPluginFactories } from "@app/common/features/core/logic/logic";
import { AuthLogicPlugin } from "~/features/auth/ui/auth-logic-plugin";
import type { AppDependencies } from "~/features/core/types";

export type GlobalPlugins = {
  auth: AuthLogicPlugin;
};

export const globalPluginFactories: LogicPluginFactories<
  AppDependencies,
  GlobalPlugins
> = {
  auth: ({ services, background }) =>
    new AuthLogicPlugin({ services, background }),
};
