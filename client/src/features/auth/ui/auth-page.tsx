import { AuthPage as CommonAuthPage } from "@/features/auth/ui";
import { useLogic } from "@/features/core/logic/use-logic";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  AuthPageLogic,
  type AuthPageLogicDependencies,
} from "./auth-page-logic";
interface AuthPageProps<T = ExtUIEvent> extends AuthPageLogicDependencies<T> {}
export default function AuthPage<T = ExtUIEvent>(props: AuthPageProps<T>) {
  const { MobileInstanceSelection, ThemePreferenceSwitch } =
    props.uiCapabilities.auth;
  const { logic, state } = useLogic({
    LogicClass: AuthPageLogic,
    deps: {
      services: props.services,
      themePreference: props.globalLogic.themePreferenceReader,
      bgModules: props.bgModules,
      storage: props.storage,
      subscriptionLogins: props.subscriptionLogins,
    },
    inputs: props,
  });
  return (
    <CommonAuthPage
      {...logic.getAuthPageProps(props)}
      themePreferenceControl={
        <ThemePreferenceSwitch
          value={state.themePreference}
          onValueChange={logic.selectThemePreference}
          size="lg"
        />
      }
      instanceSelection={
        <MobileInstanceSelection bgModules={props.bgModules} />
      }
    />
  );
}
