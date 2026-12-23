import AuthPage from "@/features/app-runtime/ui/auth-page";
import MigrationPage from "@/features/user-data-migration/ui";
import type { OptionsContextType } from "@/features/core/live/options-script/types";

export default function MigrationPageRoute({
  context,
}: {
  context: OptionsContextType;
}) {
  return <MigrationPage context={context} AuthPage={AuthPage} />;
}
