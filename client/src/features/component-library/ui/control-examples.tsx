import {
  CircleIcon,
  InfoIcon,
  ExternalLinkIcon,
  LayoutGridIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { Link } from "react-router";
import {
  Card,
  CardPanel,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../core/ui/coss/card.js";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../core/ui/coss/tooltip.js";
import { Badge } from "../../core/ui/coss/badge.js";
import { Button } from "../../core/ui/coss/button.js";
import { Group } from "../../core/ui/coss/group.js";
import { Spinner } from "../../core/ui/coss/spinner.js";
import { Tabs, TabsList, TabsTab } from "../../core/ui/coss/tabs.js";
import type { ExampleFilter } from "./component-library-logic.js";

export function ButtonExamples() {
  return (
    <section aria-label="Button, Group">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Button, Group</h2>
          </CardTitle>
          <CardDescription>
            One primary action for each form, dialog, or page.
          </CardDescription>
        </CardHeader>
        <CardPanel className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button>Primary</Button>
            <Button variant="outline">Secondary</Button>
            <Button variant="secondary">Secondary fill</Button>
            <Button variant="destructive">Danger</Button>
            <Button variant="ghost">Ghost</Button>
            <Button size="sm" variant="outline">
              Small
            </Button>
            <Button variant="outline">
              <PlusIcon />
              With icon
            </Button>
            <Button variant="outline" loading aria-label="Saving…">
              Saving…
            </Button>
            <Button variant="outline" disabled>
              Disabled
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" render={<Link to="/components" />}>
              Link to a page
            </Button>
            <Button
              variant="outline"
              render={
                <a
                  aria-label="Link to a site"
                  href="https://example.com"
                  target="_blank"
                  rel="noreferrer"
                />
              }
            >
              Link to a site
              <ExternalLinkIcon />
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Edit"
              title="Edit"
            >
              <PencilIcon />
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Remove"
              aria-keyshortcuts="Del"
              title="Remove (Del)"
            >
              <Trash2Icon />
            </Button>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="A short help text, on hover and on focus."
                  />
                }
              >
                <InfoIcon />
              </TooltipTrigger>
              <TooltipPopup align="start">
                A short help text, on hover and on focus.
              </TooltipPopup>
            </Tooltip>
          </div>
          <Group aria-label="Zoom">
            <Button variant="outline">Zoom out</Button>
            <Button variant="outline">Zoom in</Button>
          </Group>
        </CardPanel>
      </Card>
    </section>
  );
}

export function BadgeExamples() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="secondary">Neutral</Badge>
      <Badge>
        <CircleIcon fill="currentColor" aria-hidden="true" />
        Draft
      </Badge>
      <Badge variant="outline">Paid</Badge>
      <Badge variant="outline">Expires soon</Badge>
      <Badge variant="destructive">Overdue</Badge>
      <Badge variant="secondary">
        <Spinner aria-hidden="true" />
        Syncing
      </Badge>
    </div>
  );
}

export function TabsExamples({
  filter,
  onFilterChange,
}: {
  filter: ExampleFilter;
  onFilterChange: (filter: ExampleFilter) => void;
}) {
  return (
    <section aria-label="Tabs">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Tabs</h2>
          </CardTitle>
        </CardHeader>
        <CardPanel className="flex flex-col gap-3">
          <Tabs value={filter} onValueChange={onFilterChange}>
            <TabsList aria-label="Example filter" activateOnFocus loopFocus>
              <TabsTab value="open">
                Open<Badge variant="secondary">3</Badge>
              </TabsTab>
              <TabsTab value="closed">
                Closed<Badge variant="secondary">1</Badge>
              </TabsTab>
            </TabsList>
          </Tabs>
          <Tabs value={filter} onValueChange={onFilterChange}>
            <TabsList
              aria-label="Example parts"
              variant="underline"
              activateOnFocus
              loopFocus
            >
              <TabsTab value="open">Open</TabsTab>
              <TabsTab value="closed">Closed</TabsTab>
            </TabsList>
          </Tabs>
          <nav aria-label="Example links">
            <Tabs value="/components">
              <TabsList role="presentation">
                <TabsTab
                  value="/components"
                  aria-selected={undefined}
                  render={({ role: _role, ...props }, { active }) => (
                    <Link
                      {...props}
                      aria-current={active ? "page" : undefined}
                      to="/components"
                    />
                  )}
                >
                  <LayoutGridIcon />
                  Components
                </TabsTab>
              </TabsList>
            </Tabs>
          </nav>
        </CardPanel>
      </Card>
    </section>
  );
}
