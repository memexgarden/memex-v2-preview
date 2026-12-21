import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import type { MemexWebRuntimeConfig } from '@app/common/features/self-hosting/runtime-config'
import { useLogic } from '@/features/core/logic/use-logic'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { Separator } from '@/features/core/ui/coss/separator'
import { useGlobalReader } from '@/features/core/ui/global-logic-provider'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { AdminRow, AdminSection } from '../ui/admin-section'
import { BackupsCard } from '../ui/backups-card'
import { FeatureSettingsCards } from '../ui/feature-settings-cards'
import { formatDate, operationDate } from '../ui/format-date'
import { PerformanceCard } from '../ui/performance-card'
import { SelfHostingAdminLogic } from '../ui/self-hosting-admin-logic'
import { StorageCard } from '../ui/storage-card'

function formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds)) return 'Unknown'
    const days = Math.floor(seconds / 86_400)
    const hours = Math.floor((seconds % 86_400) / 3_600)
    const minutes = Math.floor((seconds % 3_600) / 60)
    return [days ? `${days}d` : '', hours ? `${hours}h` : '', `${minutes}m`]
        .filter(Boolean)
        .join(' ')
}
function formatBytes(bytes: number | undefined): string {
    if (bytes == null || !Number.isFinite(bytes)) return 'Unknown'
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    let value = bytes
    let unit = 0
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024
        unit += 1
    }
    return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}
/** `functionsAlwaysOn` becomes `Functions always on`. */
function formatIdentifier(value: string): string {
    const words = value.replace(/([A-Z])/g, ' $1').toLowerCase()
    return words.charAt(0).toUpperCase() + words.slice(1)
}

export function SelfHostingAdminPage(props: {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    runtime: MemexWebRuntimeConfig
    errorHandling: ErrorHandlingBackgroundRemoteInterface
}) {
    const features = useGlobalReader('selfHostingFeatures')
    const { logic, state: viewState } = useLogic({
        LogicClass: SelfHostingAdminLogic,
        deps: { errorHandling: props.errorHandling, features },
        inputs: {
            auth: props.auth,
            runtime: props.runtime,
        },
    })
    const { status, loading, activeAction, error, notice } = viewState
    const { runtime } = props
    const enabledCapabilities = status
        ? Object.entries(status.capabilities)
              .filter(([, value]) => value === true)
              .map(([key]) => formatIdentifier(key))
        : []
    return (
        <>
            <AdminSection
                id="settings-instance-admin"
                actionNames={['refresh']}
                error={error}
                notice={notice}
                title="Health"
                description={`Updated ${formatDate(status?.generatedAt)}`}
                action={
                    <>
                        <Badge variant={status?.ready ? 'success' : 'warning'}>
                            {loading
                                ? 'Checking'
                                : status?.ready
                                  ? 'Operational'
                                  : 'Needs attention'}
                        </Badge>
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={loading}
                            onClick={() => void logic.refresh()}
                        >
                            Refresh
                        </Button>
                    </>
                }
            >
                {status ? (
                    Object.entries(status.checks).flatMap(
                        ([name, check], index) => [
                            index > 0 && (
                                <Separator key={`separator-${name}`} />
                            ),
                            <AdminRow
                                key={name}
                                title={formatIdentifier(name)}
                                description={check.message}
                                value={
                                    <Badge
                                        variant={
                                            check.ok ? 'success' : 'warning'
                                        }
                                    >
                                        {check.ok ? 'OK' : 'Issue'}
                                    </Badge>
                                }
                            />,
                        ],
                    )
                ) : (
                    <AdminRow
                        title={
                            loading ? 'Checking this instance…' : 'No checks'
                        }
                    />
                )}
            </AdminSection>

            <AdminSection id="settings-instance-details" title="Instance">
                <AdminRow
                    title="Name"
                    value={status?.instance.displayName ?? runtime.displayName}
                />
                <Separator />
                <AdminRow
                    title="Public URL"
                    value={
                        <span className="wrap-anywhere">
                            {runtime.publicOrigin}
                        </span>
                    }
                />
                <Separator />
                <AdminRow
                    title="Server version"
                    value={
                        status?.instance.serverVersion ?? runtime.serverVersion
                    }
                />
                <Separator />
                <AdminRow
                    title="Protocol / schema"
                    value={`${status?.instance.protocolVersion ?? runtime.protocolVersion} / ${status?.instance.schemaVersion ?? '-'}`}
                />
                <Separator />
                <AdminRow
                    title="Uptime"
                    value={
                        status
                            ? formatDuration(status.runtime.uptimeSeconds)
                            : 'Unknown'
                    }
                />
                <Separator />
                <AdminRow
                    title="Memory"
                    value={formatBytes(status?.runtime.memory.rss)}
                />
            </AdminSection>

            <FeatureSettingsCards
                auth={props.auth}
                publicOrigin={runtime.publicOrigin}
                errorHandling={props.errorHandling}
            />

            <AdminSection
                id="settings-instance-updates"
                actionNames={['update-check', 'update']}
                error={error}
                notice={notice}
                title="Server updates"
                description="Signed releases. A backup runs before each update."
                action={
                    <Button
                        variant="outline"
                        size="sm"
                        loading={activeAction === 'update-check'}
                        onClick={() => void logic.checkForUpdates()}
                    >
                        Check for updates
                    </Button>
                }
            >
                {status?.update.error && (
                    <>
                        <AdminRow
                            title="Last check failed"
                            description={status.update.error}
                            value={<Badge variant="warning">Issue</Badge>}
                        />
                        <Separator />
                    </>
                )}
                <AdminRow
                    title="Installed version"
                    value={status?.update.installedVersion ?? '-'}
                />
                <Separator />
                <AdminRow
                    title="Latest version"
                    description={
                        status?.update.updateAvailable
                            ? 'Update available'
                            : 'No update offered'
                    }
                    value={
                        <>
                            {status?.update.latestVersion ?? '-'}
                            <Button
                                variant="outline"
                                size="sm"
                                loading={activeAction === 'update'}
                                disabled={!status?.update.updateAvailable}
                                onClick={() => void logic.requestUpdate()}
                            >
                                Install update
                            </Button>
                        </>
                    }
                />
                <Separator />
                <AdminRow
                    title="Last checked"
                    value={formatDate(status?.update.lastCheckedAt)}
                />
                <Separator />
                <AdminRow
                    title="Last update"
                    value={operationDate(status?.operations?.lastUpdate)}
                />
            </AdminSection>

            <BackupsCard
                logic={logic}
                state={viewState}
                auth={props.auth}
                publicOrigin={runtime.publicOrigin}
                errorHandling={props.errorHandling}
            />

            <StorageCard
                auth={props.auth}
                publicOrigin={runtime.publicOrigin}
                errorHandling={props.errorHandling}
            />

            <PerformanceCard auth={props.auth} />

            <AdminSection
                id="settings-instance-support"
                actionNames={['diagnostics']}
                error={error}
                notice={notice}
                title="Support"
                description="Sanitized runtime details for troubleshooting"
                action={
                    <Button
                        variant="outline"
                        size="sm"
                        loading={activeAction === 'diagnostics'}
                        onClick={() => void logic.downloadDiagnostics()}
                    >
                        Download diagnostics
                    </Button>
                }
            >
                <AdminRow
                    title="Administrator"
                    description={status?.admin.email ?? '-'}
                />
                <Separator />
                <AdminRow
                    title="Runtime"
                    description={
                        status
                            ? `${status.runtime.nodeVersion} / ${status.runtime.platform}-${status.runtime.architecture}`
                            : '-'
                    }
                />
                <Separator />
                <AdminRow
                    title="Capabilities"
                    description={
                        enabledCapabilities.join(', ') || 'Core library'
                    }
                />
            </AdminSection>
        </>
    )
}
