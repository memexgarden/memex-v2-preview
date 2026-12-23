import { Fieldset, FieldsetLegend } from "../../core/ui/coss/fieldset.js";
import { Alert, AlertDescription } from "../../core/ui/coss/alert.js";
import { CircleCheckIcon, SearchIcon } from "lucide-react";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  Card,
  CardPanel,
  CardHeader,
  CardTitle,
} from "../../core/ui/coss/card.js";
import { Button } from "../../core/ui/coss/button.js";
import { Checkbox } from "../../core/ui/coss/checkbox.js";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "../../core/ui/coss/field.js";
import { Input } from "../../core/ui/coss/input.js";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "../../core/ui/coss/input-group.js";
import { RadioGroup, RadioGroupItem } from "../../core/ui/coss/radio-group.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../core/ui/coss/select.js";
import { Textarea } from "../../core/ui/coss/textarea.js";
import { Label } from "../../core/ui/coss/label.js";
import { Form } from "../../core/ui/coss/form.js";
import type {
  ComponentLibraryLogic,
  ExampleChannel,
  ExamplePlan,
} from "./component-library-logic.js";

const PLANS = [
  { value: "free", label: "Free" },
  { value: "team", label: "Team" },
  { value: "business", label: "Business" },
] as const;

const CHANNELS = [
  { value: "email", label: "Email", hint: undefined },
  { value: "sms", label: "Text message", hint: undefined },
  { value: "push", label: "Push", hint: "Needs the app." },
] as const;

export function FieldExamples({ logic }: { logic: ComponentLibraryLogic }) {
  const state = useLogicState(logic);
  const query = state.search.trim();
  const example = "Invoice 1043 is overdue by nine days.";
  const matches = query
    ? example.split(
        new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"),
      )
    : [example];
  return (
    <section aria-label="Input, Textarea, InputGroup, Select, Checkbox, RadioGroup">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Input, Textarea, InputGroup, Select, Checkbox, RadioGroup</h2>
          </CardTitle>
        </CardHeader>
        <CardPanel>
          <Form
            className="grid items-start gap-4 md:grid-cols-2"
            errors={{ email: "Enter an email address" }}
            onSubmit={(event) => event.preventDefault()}
          >
            <div className="flex min-w-0 flex-col gap-4">
              <Field name="name">
                <FieldLabel>Name</FieldLabel>
                <Input
                  value={state.name}
                  onChange={(event) => logic.changeName(event.target.value)}
                />
                <FieldDescription>The name that others see.</FieldDescription>
              </Field>
              <Field name="email">
                <FieldLabel>Email</FieldLabel>
                <Input type="email" value="" onChange={() => undefined} />
                <FieldError />
              </Field>
              <Field name="search">
                <FieldLabel>Search the example text</FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    type="search"
                    value={state.search}
                    onChange={(event) => logic.changeSearch(event.target.value)}
                  />
                  <InputGroupAddon>
                    <SearchIcon aria-hidden="true" />
                  </InputGroupAddon>
                </InputGroup>
              </Field>
              <p className="text-sm text-muted-foreground">
                {matches.map((part, index) =>
                  index % 2 === 1 ? (
                    <mark
                      key={index}
                      className="rounded-sm bg-accent text-accent-foreground"
                    >
                      {part}
                    </mark>
                  ) : (
                    part
                  ),
                )}
              </p>
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <Field name="plan">
                <FieldLabel>Plan</FieldLabel>
                <Select<ExamplePlan>
                  items={PLANS}
                  value={state.plan}
                  onValueChange={(plan) => {
                    if (plan !== null) {
                      logic.choosePlan(plan);
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="start" alignItemWithTrigger={false}>
                    {PLANS.map((plan) => (
                      <SelectItem key={plan.value} value={plan.value}>
                        {plan.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="example-archive"
                  checked={state.includeArchive}
                  onCheckedChange={(checked) =>
                    logic.setIncludeArchive(checked)
                  }
                  aria-describedby="example-archive-description"
                />
                <div className="flex flex-col gap-1">
                  <Label htmlFor="example-archive">
                    Include archived items
                  </Label>
                  <p
                    id="example-archive-description"
                    className="text-xs text-muted-foreground"
                  >
                    Archived items stay in the list.
                  </p>
                </div>
              </div>
              <Fieldset className="flex flex-col gap-3">
                <FieldsetLegend id="example-channel-label">
                  Channel
                </FieldsetLegend>
                <RadioGroup
                  value={state.channel}
                  onValueChange={(channel: ExampleChannel) =>
                    logic.chooseChannel(channel)
                  }
                  aria-labelledby="example-channel-label"
                >
                  {CHANNELS.map((channel) => (
                    <Label key={channel.value}>
                      <RadioGroupItem value={channel.value} />
                      {channel.label}
                      {channel.hint ? ` (${channel.hint})` : ""}
                    </Label>
                  ))}
                </RadioGroup>
              </Fieldset>
            </div>
          </Form>
        </CardPanel>
      </Card>
    </section>
  );
}

export function FormExamples({ logic }: { logic: ComponentLibraryLogic }) {
  const state = useLogicState(logic);
  return (
    <section aria-label="Field, Fieldset, Form">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Field, Fieldset, Form</h2>
          </CardTitle>
        </CardHeader>
        <CardPanel>
          <Form
            className="flex w-full flex-col gap-4"
            errors={{ contactName: state.contactNameError ?? [] }}
            aria-label="Example form"
            onSubmit={(event) => {
              event.preventDefault();
              logic.submitForm();
            }}
          >
            <Field name="contactName">
              <FieldLabel>Contact name</FieldLabel>
              <Input
                value={state.contactName}
                onChange={(event) =>
                  logic.changeContactName(event.target.value)
                }
              />
              <FieldError />
            </Field>
            <Fieldset className="flex flex-col gap-3">
              <FieldsetLegend>Details</FieldsetLegend>
              <p className="text-sm text-muted-foreground">
                Shown to your team.
              </p>
              <div className="flex flex-col gap-4">
                <Field name="note">
                  <FieldLabel>Note</FieldLabel>
                  <Textarea
                    rows={3}
                    value={state.note}
                    onChange={(event) => logic.changeNote(event.target.value)}
                  />
                </Field>
              </div>
            </Fieldset>
            {state.submitted && (
              <output>
                <Alert role="presentation">
                  <CircleCheckIcon aria-hidden="true" />
                  <AlertDescription>Saved.</AlertDescription>
                </Alert>
              </output>
            )}
            <div className="flex gap-2">
              <Button type="submit">Save contact</Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => logic.cancelForm()}
              >
                Cancel
              </Button>
            </div>
          </Form>
        </CardPanel>
      </Card>
    </section>
  );
}
