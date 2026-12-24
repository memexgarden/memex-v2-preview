import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/features/core/ui/coss/card";
import { WarningButton } from "@/features/core/ui/project-registry/warning-button/warning-button";
import { ZapIcon } from "@/features/icons/ui";

export function WarningButtonExamples() {
  return (
    <section aria-label="Warning button">
      <Card>
        <CardHeader>
          <CardTitle render={<h3 />}>Warning button</CardTitle>
          <CardDescription>
            Points out an optional step, such as an upgrade. It takes the sizes
            and states of the stock Button.
          </CardDescription>
        </CardHeader>
        <CardPanel className="flex flex-wrap items-center gap-2">
          <WarningButton size="sm">
            <ZapIcon aria-hidden="true" />
            Upgrade
          </WarningButton>
          <WarningButton>Default size</WarningButton>
          <WarningButton disabled>Disabled</WarningButton>
          <WarningButton loading aria-label="Upgrade, loading">
            Loading
          </WarningButton>
        </CardPanel>
      </Card>
    </section>
  );
}
