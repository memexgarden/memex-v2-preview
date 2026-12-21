import { Fragment } from 'react'
import { Separator } from '@/features/core/ui/coss/separator'
import {
    Card,
    CardFrame,
    CardFrameHeader,
    CardFrameTitle,
    CardFrameDescription,
} from '@/features/core/ui/coss/card'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { getVisibleFeatureFlagStates } from '@app/common/features/feature-flags'
import { SettingsPageProps } from './types'
import { Switch } from '@/features/core/ui/coss/switch'
import { type FeatureFlagId } from '@app/common/features/feature-flags'
export function LabsPage({
    logic,
    settings,
    featureFlagStates,
}: SettingsPageProps & {
    featureFlagStates: ReturnType<typeof getVisibleFeatureFlagStates>
}) {
    return (
        <CardFrame
            render={<section />}
            id="settings-feature-flags"
            tabIndex={-1}
            aria-label={settings.featureFlags.label}
        >
            <CardFrameHeader>
                <CardFrameTitle render={<h2 />}>
                    {settings.featureFlags.label}
                </CardFrameTitle>
                <CardFrameDescription>
                    {settings.featureFlags.description}
                </CardFrameDescription>
            </CardFrameHeader>
            <Card>
                {featureFlagStates.map((flagState, index) => (
                    <Fragment key={flagState.definition.id}>
                        {index > 0 && <Separator />}
                        <Field
                            className={
                                '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                            }
                            data-slot={'setting-row'}
                        >
                            <FieldLabel className="w-full cursor-pointer">
                                <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                    <div className="min-w-0 flex-1">
                                        <h3 className="text-sm font-medium">
                                            {flagState.definition.label}
                                        </h3>
                                        <div className="text-sm font-normal text-muted-foreground">
                                            {flagState.definition.description}
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {
                                            <Switch
                                                checked={
                                                    flagState.displayChecked
                                                }
                                                disabled={!flagState.canManage}
                                                onCheckedChange={(enabled) => {
                                                    logic.setFeatureFlagEnabled(
                                                        flagState.definition
                                                            .id as FeatureFlagId,
                                                        enabled,
                                                    )
                                                }}
                                                aria-label={`Toggle ${flagState.definition.label}`}
                                            />
                                        }
                                    </div>
                                </div>
                            </FieldLabel>
                        </Field>
                    </Fragment>
                ))}
            </Card>
        </CardFrame>
    )
}
