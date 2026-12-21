import { CircleAlertIcon, CircleCheckIcon } from '@/features/icons'
import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import type {
    MemexPerformanceSettingDefinition,
    MemexPerformanceSettingValue,
} from '@app/common/features/self-hosting/performance'
import { useLogic } from '@/features/core/logic/use-logic'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import {
    Select,
    SelectItem,
    SelectPopup,
    SelectTrigger,
    SelectValue,
} from '@/features/core/ui/components/responsive-select'
import {
    Accordion,
    AccordionItem,
    AccordionPanel,
    AccordionTrigger,
} from '@/features/core/ui/coss/accordion'
import {
    Alert,
    AlertAction,
    AlertDescription,
    AlertTitle,
} from '@/features/core/ui/coss/alert'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import {
    Field,
    FieldDescription,
    FieldError,
    FieldLabel,
} from '@/features/core/ui/coss/field'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
    InputGroupText,
} from '@/features/core/ui/coss/input-group'
import { RadioGroup } from '@/features/core/ui/coss/radio-group'
import { Separator } from '@/features/core/ui/coss/separator'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Switch } from '@/features/core/ui/coss/switch'
import { useUIContext } from '@/ui-scripts/context-provider'
import { AdminSection } from './admin-section'
import { ChoiceRow } from './choice-row'
import {
    PerformanceCardLogic,
    computePerformanceChanges,
    formatPerformanceServiceName,
    formatSettingRestartText,
} from './performance-card-logic'

function formatTimestamp(value: string | null | undefined): string {
    if (!value) return 'Not available'
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime())
        ? value
        : new Intl.DateTimeFormat(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
          }).format(parsed)
}

function SettingRestartMarker(props: {
    setting: MemexPerformanceSettingDefinition
}) {
    const { setting } = props
    return (
        <div className="flex flex-wrap items-center gap-2">
            <FieldDescription>
                {formatSettingRestartText(setting)}
            </FieldDescription>
            {setting.restartServices.length > 0 && (
                <Badge
                    variant={setting.downtime ? 'warning' : 'secondary'}
                    size="sm"
                >
                    {setting.downtime ? 'Brief downtime' : 'No downtime'}
                </Badge>
            )}
        </div>
    )
}

function ActiveBadge() {
    return (
        <Badge variant="success" size="sm">
            <CircleCheckIcon aria-hidden="true" />
            Active
        </Badge>
    )
}

/** One service limit, with its control on the right like the other settings rows. */
function PerformanceSettingRow({
    setting,
    logic,
    value,
    numericText,
    errorMessage,
    disabled,
}: {
    setting: MemexPerformanceSettingDefinition
    logic: PerformanceCardLogic
    value: MemexPerformanceSettingValue | undefined
    numericText: string
    errorMessage: string | undefined
    disabled: boolean
}) {
    const options = setting.options ?? []
    return (
        <Field
            name={setting.id}
            invalid={Boolean(errorMessage)}
            disabled={disabled}
            className="@container/setting-row w-full"
        >
            <div className="flex w-full flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <FieldLabel>{setting.label}</FieldLabel>
                    <SettingRestartMarker setting={setting} />
                </div>
                {setting.type === 'boolean' ? (
                    <Switch
                        checked={Boolean(value)}
                        disabled={disabled}
                        onCheckedChange={(checked) =>
                            logic.setBooleanValue(setting.id, checked)
                        }
                    />
                ) : (
                    <div className="min-w-0 flex-1 @min-[32rem]/setting-row:w-50 @min-[32rem]/setting-row:flex-none">
                        {setting.type === 'enum' ? (
                            <Select
                                items={options}
                                value={String(value ?? '')}
                                disabled={disabled}
                                onValueChange={(nextValue) =>
                                    logic.setEnumValue(setting.id, nextValue)
                                }
                            >
                                <SelectTrigger
                                    size="sm"
                                    aria-label={setting.label}
                                >
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectPopup aria-label={setting.label}>
                                    {options.map((option) => (
                                        <SelectItem
                                            key={option.value}
                                            value={option.value}
                                        >
                                            {option.label}
                                        </SelectItem>
                                    ))}
                                </SelectPopup>
                            </Select>
                        ) : (
                            <InputGroup>
                                <InputGroupInput
                                    size="sm"
                                    type="number"
                                    inputMode="numeric"
                                    min={setting.min}
                                    max={setting.max}
                                    step={1}
                                    value={numericText}
                                    disabled={disabled}
                                    onChange={(event) =>
                                        logic.setNumericInput(
                                            setting.id,
                                            event.target.value,
                                        )
                                    }
                                />
                                {setting.unit && (
                                    <InputGroupAddon align="inline-end">
                                        <InputGroupText>
                                            {setting.unit}
                                        </InputGroupText>
                                    </InputGroupAddon>
                                )}
                            </InputGroup>
                        )}
                    </div>
                )}
            </div>
            {errorMessage && <FieldError match>{errorMessage}</FieldError>}
        </Field>
    )
}

export function PerformanceCard(props: {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
}) {
    const { bgModules, services } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: PerformanceCardLogic,
        deps: { bgModules, adminUpdate: services.adminUpdate },
        inputs: { auth: props.auth },
    })

    const {
        loadState,
        loadError,
        applyState,
        applyError,
        pollError,
        catalogue,
        current,
        pending,
        lastResult,
        selectedPreset,
        draftValues,
        numericInputText,
        fieldErrors,
    } = state

    const isApplying = applyState === 'running'
    const isPending = pending !== null
    const isBusy = isApplying || isPending
    const hasFieldErrors = Object.keys(fieldErrors).length > 0

    const changeSummary = computePerformanceChanges({
        catalogue,
        current,
        selectedPreset,
        draftValues,
    })
    const changedSet = new Set(changeSummary.changedSettingIds)
    const showApply = !isPending && (changeSummary.hasChanges || hasFieldErrors)
    const canApply =
        Boolean(catalogue) &&
        selectedPreset !== null &&
        changeSummary.hasChanges &&
        !hasFieldErrors &&
        !isBusy

    const renderSettingRow = (setting: MemexPerformanceSettingDefinition) => (
        <PerformanceSettingRow
            key={setting.id}
            setting={setting}
            logic={logic}
            value={draftValues[setting.id]}
            numericText={numericInputText[setting.id] ?? ''}
            errorMessage={fieldErrors[setting.id]}
            disabled={isBusy}
        />
    )

    const totalRestartServices =
        changeSummary.downtimeServices.length +
        changeSummary.noDowntimeServices.length

    return (
        <>
            <AdminSection
                id="settings-instance-performance"
                title="Performance"
                description={
                    !showApply
                        ? 'Choose a preset, or Custom to set individual service limits.'
                        : hasFieldErrors
                          ? 'Fix the highlighted values before applying.'
                          : `${changeSummary.changedSettingIds.length} ${changeSummary.changedSettingIds.length === 1 ? 'setting' : 'settings'} to apply · ${totalRestartServices} ${totalRestartServices === 1 ? 'service' : 'services'} will restart`
                }
                action={
                    showApply && (
                        <Button
                            variant="outline"
                            size="sm"
                            loading={isApplying}
                            disabled={!canApply}
                            aria-label={
                                isApplying
                                    ? 'Applying performance settings'
                                    : undefined
                            }
                            onClick={() => void logic.apply()}
                        >
                            Apply
                        </Button>
                    )
                }
            >
                <div className="flex flex-col gap-3 px-6 py-4 empty:hidden">
                    {loadState === 'error' && loadError && (
                        <Alert variant="error">
                            <CircleAlertIcon />
                            <AlertTitle>
                                Could not load performance settings
                            </AlertTitle>
                            <AlertDescription>{loadError}</AlertDescription>
                            <AlertAction>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void logic.load()}
                                >
                                    Retry
                                </Button>
                            </AlertAction>
                        </Alert>
                    )}

                    {isPending && pending && (
                        <Alert variant="info">
                            <Spinner />
                            <AlertTitle>
                                Applying performance settings…
                            </AlertTitle>
                            <AlertDescription>
                                {pending.restartServices.length > 0
                                    ? `Restarting: ${pending.restartServices
                                          .map(formatPerformanceServiceName)
                                          .join(', ')}.`
                                    : 'Waiting for the operations runner to finish applying settings.'}
                            </AlertDescription>
                        </Alert>
                    )}

                    {applyError && (
                        <Alert variant="error">
                            <CircleAlertIcon />
                            <AlertTitle>
                                Could not apply performance settings
                            </AlertTitle>
                            <AlertDescription>{applyError}</AlertDescription>
                        </Alert>
                    )}

                    {pollError && (
                        <Alert variant="error">
                            <CircleAlertIcon />
                            <AlertTitle>Could not refresh status</AlertTitle>
                            <AlertDescription>{pollError}</AlertDescription>
                        </Alert>
                    )}

                    {!isPending &&
                        !applyError &&
                        lastResult?.status === 'complete' && (
                            <Alert variant="success">
                                <CircleCheckIcon />
                                <AlertTitle>
                                    Performance settings applied
                                </AlertTitle>
                                <AlertDescription>
                                    {`Completed ${formatTimestamp(lastResult.finishedAt)}.`}
                                </AlertDescription>
                            </Alert>
                        )}

                    {!isPending &&
                        !applyError &&
                        lastResult?.status === 'failed' && (
                            <Alert variant="error">
                                <CircleAlertIcon />
                                <AlertTitle>
                                    Last performance update failed
                                </AlertTitle>
                                <AlertDescription>
                                    {lastResult.error ??
                                        'The operations runner failed to apply the requested performance settings.'}
                                </AlertDescription>
                            </Alert>
                        )}

                    {loadState === 'running' && !catalogue && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                            <Spinner />
                            <span>Loading performance settings…</span>
                        </div>
                    )}
                </div>
                {catalogue && (
                    <>
                        <div className="@container/setting-row px-6 py-4">
                            <RadioGroup
                                className="grid w-full grid-cols-1 @lg/setting-row:grid-cols-2"
                                aria-label="Performance preset"
                                value={selectedPreset}
                                onValueChange={(value: string) =>
                                    logic.selectPreset([value])
                                }
                                disabled={isBusy}
                            >
                                {catalogue.presets.map((preset) => (
                                    <ChoiceRow
                                        key={preset.id}
                                        value={preset.id}
                                        title={preset.label}
                                        description={preset.description}
                                        details={[
                                            preset.ramBudget,
                                            preset.monthlyCost,
                                        ]}
                                        badge={
                                            current?.preset === preset.id && (
                                                <ActiveBadge />
                                            )
                                        }
                                    />
                                ))}
                                <ChoiceRow
                                    value="custom"
                                    title="Custom"
                                    details={['Your own limits']}
                                    description="Set memory, connections and idle sleep for each service yourself. Starts from the current values."
                                    badge={
                                        current?.preset === 'custom' && (
                                            <ActiveBadge />
                                        )
                                    }
                                />
                            </RadioGroup>
                        </div>
                        {selectedPreset === 'custom' && (
                            <>
                                <Separator />
                                <div className="px-6">
                                    <Accordion multiple>
                                        {catalogue.groups.map((group) => {
                                            const groupSettings =
                                                catalogue.settings.filter(
                                                    (setting) =>
                                                        setting.group ===
                                                        group.id,
                                                )
                                            const changedInGroup = current
                                                ? groupSettings.filter(
                                                      (setting) =>
                                                          changedSet.has(
                                                              setting.id,
                                                          ),
                                                  ).length
                                                : 0

                                            return (
                                                <AccordionItem
                                                    key={group.id}
                                                    value={group.id}
                                                >
                                                    <AccordionTrigger>
                                                        <span className="flex flex-wrap items-center gap-2">
                                                            <span>
                                                                {group.label}
                                                            </span>
                                                            <Badge
                                                                variant="outline"
                                                                size="sm"
                                                            >
                                                                {`${groupSettings.length} ${groupSettings.length === 1 ? 'setting' : 'settings'}`}
                                                            </Badge>
                                                            {changedInGroup >
                                                                0 && (
                                                                <Badge
                                                                    variant="info"
                                                                    size="sm"
                                                                >
                                                                    {`${changedInGroup} changed`}
                                                                </Badge>
                                                            )}
                                                        </span>
                                                    </AccordionTrigger>
                                                    <AccordionPanel>
                                                        <div className="flex flex-col gap-4">
                                                            {groupSettings.map(
                                                                renderSettingRow,
                                                            )}
                                                        </div>
                                                    </AccordionPanel>
                                                </AccordionItem>
                                            )
                                        })}
                                    </Accordion>
                                </div>
                            </>
                        )}
                    </>
                )}
            </AdminSection>
            <ConfirmationDialog logic={logic.plugins.confirmation} />
        </>
    )
}
