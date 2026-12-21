import { Fragment, useId } from 'react'
import { Separator } from '@/features/core/ui/coss/separator'
import {
    Card,
    CardFrame,
    CardFrameAction,
    CardFrameHeader,
    CardFrameTitle,
    CardFrameDescription,
} from '@/features/core/ui/coss/card'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { SettingsPageProps } from './types'
import Icon from '@/features/icons/icon'
import { Input } from '@/features/core/ui/coss/input'
import { Button } from '@/features/core/ui/coss/button'
import { Switch } from '@/features/core/ui/coss/switch'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { CHROME_WEBSTORE_DOWNLOAD_URL } from '@/features/onboarding/download-target'
import {
    Dialog,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogPopup,
    DialogTitle,
} from '@/features/core/ui/coss/dialog'
import { useOverlay } from '@/features/core/ui/components/overlay'
import {
    SPECIAL_TAG_TYPE_TO_NAME,
    SPECIAL_TAG_TYPES,
} from '@app/common/features/page-interactions/constants'
import { X_OWN_KEY_REQUIRED_FIELDS } from '@app/common/features/twitter/x-developer-credentials'
import {
    X_SYNC_IMPORT_FEEDS,
    type XSyncImportFeed,
} from '@app/common/features/x-sync/types'
import {
    X_DEVELOPER_CREDENTIAL_CONFIG,
    X_FULL_SYNC_DESCRIPTION,
    X_EXTENSION_REQUIRED_NOTICE,
    X_FULL_SYNC_LABEL,
    X_INTEGRATION_EXTENSION_DESCRIPTION,
    X_FULL_SYNC_NOTICE_DESCRIPTION,
    X_FULL_SYNC_NOTICE_TITLE,
    X_IN_FEED_SAVE_TYPES,
    X_PEOPLE_SAVE_TYPE_ROWS,
    X_INTEGRATION_DESCRIPTIONS,
    X_SYNC_IMPORT_FEED_LABELS,
} from '../constants'
import { InfoIcon, RotateCwIcon } from '@/features/icons'
import { SaveTypeRow } from './save-type-row'
import { SocialFeedIntegrations } from './social-feed-integrations'
function XFullSyncNoticeDialog({
    context,
    open,
    onClose,
    onEnable,
}: Pick<SettingsPageProps, 'context'> & {
    open: boolean
    onClose: () => void
    onEnable: () => void
}) {
    const overlay = useOverlay({
        kind: 'dialog',
        isOpen: open,
        onClose,
        shadowRoot: context.shadowRoot,
        documentSurface: context.shadowRoot ? 'injected' : 'owned',
    })
    if (!open) {
        return null
    }
    return (
        <Dialog {...overlay.rootProps} {...overlay.modalProps}>
            <DialogPopup
                portalProps={overlay.portalProps}
                {...overlay.popupProps}
                {...overlay.focusProps}
                showCloseButton={false}
            >
                <DialogHeader>
                    <DialogTitle>{X_FULL_SYNC_NOTICE_TITLE}</DialogTitle>
                    <DialogDescription>
                        {X_FULL_SYNC_NOTICE_DESCRIPTION}
                    </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                    <Button onClick={onClose} variant={'outline'}>
                        {'Close'}
                    </Button>
                    <Button onClick={onEnable} variant={'default'}>
                        {'Enable full sync'}
                    </Button>
                </DialogFooter>
            </DialogPopup>
        </Dialog>
    )
}
function SyncStatus({
    taskState,
    error,
    fallbackError,
    showSuccess = true,
}: {
    taskState: string
    error: string | null | undefined
    fallbackError: string
    showSuccess?: boolean
}) {
    if (taskState === 'error') {
        return (
            <span className={cn('text-destructive-foreground', undefined)}>
                {<>{error ?? fallbackError}</>}
            </span>
        )
    }
    return taskState === 'success' && showSuccess ? <>Sync completed.</> : null
}
function XSyncRows({
    logic,
    state,
}: Pick<SettingsPageProps, 'logic' | 'state'>) {
    const status = state.xSyncStatus
    const estimate = state.xSyncEstimate
    const running = state.xSyncState === 'running'
    const importStates = Object.entries(status?.importState ?? {})
    const error = state.xSyncError ?? status?.lastErrorMessage
    return (
        <>
            <Separator />
            <Field
                className={
                    '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                }
                data-slot={'setting-row'}
            >
                <div className="flex w-full flex-wrap items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-medium">{'X sync'}</h3>
                        <div className="text-sm text-muted-foreground">
                            {status?.connected
                                ? `Connected as @${status.xUsername}${status.authMode === 'own_keys' ? ' with your own X keys.' : '.'}`
                                : 'Connect X to save new bookmarks, likes, retweets and your own posts automatically. Only items from after you connect are saved. Importing your history needs your own X keys.'}
                        </div>
                        <div className="text-sm text-muted-foreground">
                            {error ? (
                                <span
                                    className={cn(
                                        'text-destructive-foreground',
                                        undefined,
                                    )}
                                >
                                    {<>{error}</>}
                                </span>
                            ) : undefined}
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        {
                            <>
                                {status?.connected ? (
                                    <Button
                                        onClick={() =>
                                            void logic.disconnectXSync()
                                        }
                                        disabled={running}
                                        variant={'outline'}
                                        size={'sm'}
                                    >
                                        {'Disconnect X'}
                                    </Button>
                                ) : (
                                    <Button
                                        onClick={() =>
                                            void logic.connectXSync()
                                        }
                                        disabled={running}
                                        variant={'outline'}
                                        size={'sm'}
                                    >
                                        {'Connect X'}
                                    </Button>
                                )}
                                {status?.authMode !== 'own_keys' ? (
                                    <Button
                                        onClick={() =>
                                            void logic.connectXSyncWithOwnKeys()
                                        }
                                        disabled={running}
                                        variant={'outline'}
                                        size={'sm'}
                                    >
                                        {'Use my own X keys'}
                                    </Button>
                                ) : null}
                                {status?.canImport ? (
                                    <Button
                                        onClick={() =>
                                            void logic.loadXSyncImportEstimate()
                                        }
                                        disabled={running}
                                        variant={'outline'}
                                        size={'sm'}
                                    >
                                        {'Estimate history import'}
                                    </Button>
                                ) : null}
                            </>
                        }
                    </div>
                </div>
            </Field>
            {status?.canImport && estimate ? (
                <>
                    <Separator />
                    <Field
                        className={
                            '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                        }
                        data-slot={'setting-row'}
                    >
                        <div className="flex w-full flex-wrap items-center justify-between gap-4">
                            <div className="min-w-0 flex-1">
                                <h3 className="text-sm font-medium">
                                    {'History import'}
                                </h3>
                                <div className="text-sm text-muted-foreground">
                                    {
                                        <>
                                            {estimate.items.map((item) => (
                                                <span key={item.feed}>
                                                    {
                                                        X_SYNC_IMPORT_FEED_LABELS[
                                                            item.feed
                                                        ]
                                                    }
                                                    :{' '}
                                                    {item.isUpperLimit
                                                        ? 'up to '
                                                        : ''}
                                                    {item.count.toLocaleString()}{' '}
                                                    items, up to $
                                                    {item.xCostUsd.toFixed(2)}{' '}
                                                    on your X bill and{' '}
                                                    {item.memexCredits.toLocaleString()}{' '}
                                                    credits
                                                    <br />
                                                </span>
                                            ))}
                                            These are maximums. Items already in
                                            your library cost no credits. Video
                                            transcripts are charged on top.
                                        </>
                                    }
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                {
                                    <Button
                                        onClick={() =>
                                            void logic.startXSyncImport([
                                                ...X_SYNC_IMPORT_FEEDS,
                                            ])
                                        }
                                        disabled={running}
                                        variant={'outline'}
                                        size={'sm'}
                                    >
                                        {'Start import'}
                                    </Button>
                                }
                            </div>
                        </div>
                    </Field>
                </>
            ) : null}
            {importStates.map(([feed, importState]) => (
                <Fragment key={feed}>
                    <Separator />
                    <Field
                        className={
                            '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                        }
                        data-slot={'setting-row'}
                    >
                        <div className="flex w-full flex-wrap items-center justify-between gap-4">
                            <div className="min-w-0 flex-1">
                                <h3 className="text-sm font-medium">
                                    {
                                        X_SYNC_IMPORT_FEED_LABELS[
                                            feed as XSyncImportFeed
                                        ]
                                    }
                                </h3>
                                <div className="text-sm text-muted-foreground">{`${importState.status}, ${importState.processedCount.toLocaleString()} items${importState.errorMessage ? ` (${importState.errorMessage})` : ''}`}</div>
                            </div>
                        </div>
                    </Field>
                </Fragment>
            ))}
        </>
    )
}
export function IntegrationsPage({
    context,
    logic,
    state,
    viewLogic,
    viewState,
    settings,
    isKindleImportEnabled,
    isXSyncEnabled,
}: SettingsPageProps & {
    isKindleImportEnabled: boolean
    isXSyncEnabled: boolean
}) {
    const { xDeveloperCredentials } = viewState
    const isSavingCredentials =
        state.updateXDeveloperCredentialsState === 'running'
    const hasAllXCredentials = X_OWN_KEY_REQUIRED_FIELDS.every(
        (field) => state.xDeveloperCredentialStatus?.fieldHints[field] != null,
    )
    // Saved keys keep the section open; deleting them is how it turns off.
    const hasSavedXCredentials = X_OWN_KEY_REQUIRED_FIELDS.some(
        (field) => state.xDeveloperCredentialStatus?.fieldHints[field] != null,
    )
    const isXFullSyncOpen = hasSavedXCredentials || viewState.isXFullSyncOpen
    // Followers, followings and full sync stay behind X sync's flag while
    // their backend is unfinished.
    const isXFullSyncVisible = isXSyncEnabled
    const xIntegrationSwitchId = useId()
    const hasKindleImportActivated =
        settings.kindleImport.config.lastSyncAt != null
    return (
        <>
            <CardFrame
                render={<section />}
                id="settings-x"
                tabIndex={-1}
                aria-label={settings.xIntegration.label}
            >
                <CardFrameHeader
                    render={
                        <label
                            htmlFor={xIntegrationSwitchId}
                            aria-label={settings.xIntegration.label}
                        />
                    }
                    className="cursor-pointer"
                >
                    <CardFrameTitle render={<h2 />}>
                        {settings.xIntegration.label}
                    </CardFrameTitle>
                    <CardFrameDescription>
                        {isXFullSyncVisible
                            ? settings.xIntegration.description
                            : X_INTEGRATION_EXTENSION_DESCRIPTION}
                    </CardFrameDescription>
                    <CardFrameAction className="items-center">
                        <Switch
                            id={xIntegrationSwitchId}
                            checked={settings.xIntegration.config.enabled}
                            onCheckedChange={(checked) =>
                                void logic.setXIntegrationEnabled(checked)
                            }
                            aria-label={`Toggle ${settings.xIntegration.label}`}
                        />
                    </CardFrameAction>
                </CardFrameHeader>
                {settings.xIntegration.config.enabled ? (
                    <Card>
                        <div className="flex flex-col">
                            <div className="px-6 pt-4">
                                <Alert variant="info">
                                    <InfoIcon aria-hidden="true" />
                                    <AlertDescription>
                                        {X_EXTENSION_REQUIRED_NOTICE}
                                    </AlertDescription>
                                    <AlertAction>
                                        <Button
                                            render={
                                                <a
                                                    href={
                                                        CHROME_WEBSTORE_DOWNLOAD_URL
                                                    }
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    aria-label="Install extension"
                                                />
                                            }
                                            variant="outline"
                                            size="sm"
                                        >
                                            <Icon icon="chromeMonochrome" />
                                            {'Install extension'}
                                        </Button>
                                    </AlertAction>
                                </Alert>
                            </div>
                            {X_IN_FEED_SAVE_TYPES.map((saveType, index) => {
                                const enabled =
                                    settings.xIntegration.config.enabledSaveTypes.includes(
                                        saveType,
                                    )
                                return (
                                    <Fragment key={saveType}>
                                        {index > 0 && <Separator />}
                                        <SaveTypeRow
                                            title={
                                                SPECIAL_TAG_TYPE_TO_NAME[
                                                    saveType
                                                ]
                                            }
                                            description={
                                                X_INTEGRATION_DESCRIPTIONS[
                                                    saveType
                                                ]
                                            }
                                            ariaLabel={`Toggle ${SPECIAL_TAG_TYPE_TO_NAME[saveType]}`}
                                            enabled={enabled}
                                            onChange={(checked) => {
                                                void logic.setXIntegrationSaveTypeEnabled(
                                                    saveType,
                                                    checked,
                                                )
                                            }}
                                        />
                                    </Fragment>
                                )
                            })}
                            {(isXFullSyncVisible
                                ? X_PEOPLE_SAVE_TYPE_ROWS
                                : []
                            ).map((row) => (
                                <Fragment key={row.saveType}>
                                    <Separator />
                                    <SaveTypeRow
                                        title={row.title}
                                        description={row.description}
                                        ariaLabel={`Toggle ${row.title}`}
                                        enabled={
                                            hasAllXCredentials &&
                                            settings.xIntegration.config.enabledSaveTypes.includes(
                                                row.saveType,
                                            )
                                        }
                                        onChange={(checked) => {
                                            void viewLogic.setXPeopleSaveTypeEnabled(
                                                row.saveType,
                                                checked,
                                            )
                                        }}
                                    />
                                </Fragment>
                            ))}
                            {isXSyncEnabled ? (
                                <XSyncRows logic={logic} state={state} />
                            ) : null}
                            {isXFullSyncVisible ? (
                                <>
                                    <Separator />
                                    <SaveTypeRow
                                        title={X_FULL_SYNC_LABEL}
                                        description={X_FULL_SYNC_DESCRIPTION}
                                        ariaLabel={`Toggle ${X_FULL_SYNC_LABEL}`}
                                        enabled={isXFullSyncOpen}
                                        disabled={hasSavedXCredentials}
                                        onChange={viewLogic.setXFullSyncOpen}
                                    />
                                </>
                            ) : null}
                            {isXFullSyncVisible && isXFullSyncOpen ? (
                                <>
                                    {X_OWN_KEY_REQUIRED_FIELDS.map((field) => {
                                        const config =
                                            X_DEVELOPER_CREDENTIAL_CONFIG[field]
                                        const savedHint =
                                            state.xDeveloperCredentialStatus
                                                ?.fieldHints[field] ?? null
                                        return (
                                            <Fragment key={field}>
                                                <Separator />
                                                <Field
                                                    className={
                                                        '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                                    }
                                                    data-slot={'setting-row'}
                                                >
                                                    <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                                        <div className="min-w-0 flex-1">
                                                            <h3 className="text-sm font-medium">
                                                                {config.label}
                                                            </h3>
                                                        </div>
                                                        <div className="flex items-center gap-2">
                                                            {
                                                                <div
                                                                    className={cn(
                                                                        'flex-1 min-w-0 @min-[32rem]/setting-row:flex-none @min-[32rem]/setting-row:w-50',
                                                                        cn(
                                                                            '@min-[32rem]/setting-row:w-70',
                                                                            undefined,
                                                                        ),
                                                                    )}
                                                                >
                                                                    {
                                                                        <>
                                                                            <Input
                                                                                value={
                                                                                    xDeveloperCredentials[
                                                                                        field
                                                                                    ]
                                                                                }
                                                                                type="password"
                                                                                placeholder={
                                                                                    config.placeholder
                                                                                }
                                                                                disabled={
                                                                                    isSavingCredentials
                                                                                }
                                                                                onFocus={() =>
                                                                                    viewLogic.clearSavedXDeveloperCredentialHint(
                                                                                        field,
                                                                                        savedHint,
                                                                                    )
                                                                                }
                                                                                onBlur={() =>
                                                                                    void viewLogic.saveXDeveloperCredentialsOnBlur(
                                                                                        field,
                                                                                    )
                                                                                }
                                                                                onChange={(
                                                                                    event,
                                                                                ) =>
                                                                                    ((
                                                                                        value,
                                                                                    ) =>
                                                                                        viewLogic.setXDeveloperCredential(
                                                                                            field,
                                                                                            value,
                                                                                        ))(
                                                                                        event
                                                                                            .target
                                                                                            .value,
                                                                                    )
                                                                                }
                                                                                aria-label={
                                                                                    config.label
                                                                                }
                                                                                size={
                                                                                    'sm'
                                                                                }
                                                                            />
                                                                        </>
                                                                    }
                                                                </div>
                                                            }
                                                        </div>
                                                    </div>
                                                </Field>
                                            </Fragment>
                                        )
                                    })}
                                    {state.xDeveloperCredentialError ? (
                                        <div className="px-6 pb-4 text-sm text-destructive-foreground">
                                            {state.xDeveloperCredentialError}
                                        </div>
                                    ) : null}
                                    {hasAllXCredentials ? (
                                        <div className="px-6 pb-4">
                                            <Button
                                                onClick={() =>
                                                    void viewLogic.removeXDeveloperCredentials()
                                                }
                                                disabled={isSavingCredentials}
                                                variant={'outline'}
                                                size={'sm'}
                                            >
                                                {'Delete credentials'}
                                            </Button>
                                        </div>
                                    ) : null}
                                    {SPECIAL_TAG_TYPES.filter(
                                        (saveType) =>
                                            hasAllXCredentials &&
                                            !X_IN_FEED_SAVE_TYPES.includes(
                                                saveType,
                                            ) &&
                                            !X_PEOPLE_SAVE_TYPE_ROWS.some(
                                                (row) =>
                                                    row.saveType === saveType,
                                            ),
                                    ).map((saveType) => {
                                        const enabled =
                                            settings.xIntegration.config.enabledSaveTypes.includes(
                                                saveType,
                                            )
                                        return (
                                            <Fragment key={saveType}>
                                                <Separator />
                                                <SaveTypeRow
                                                    title={
                                                        SPECIAL_TAG_TYPE_TO_NAME[
                                                            saveType
                                                        ]
                                                    }
                                                    description={
                                                        X_INTEGRATION_DESCRIPTIONS[
                                                            saveType
                                                        ]
                                                    }
                                                    ariaLabel={`Toggle ${SPECIAL_TAG_TYPE_TO_NAME[saveType]}`}
                                                    enabled={enabled}
                                                    onChange={(checked) => {
                                                        void logic.setXIntegrationSaveTypeEnabled(
                                                            saveType,
                                                            checked,
                                                        )
                                                    }}
                                                />
                                            </Fragment>
                                        )
                                    })}
                                </>
                            ) : null}
                        </div>
                    </Card>
                ) : null}
            </CardFrame>

            <SocialFeedIntegrations logic={logic} settings={settings} />

            {isKindleImportEnabled && (
                <CardFrame
                    render={<section />}
                    id="settings-kindle"
                    tabIndex={-1}
                    aria-label={'Kindle'}
                >
                    <CardFrameHeader>
                        <CardFrameTitle render={<h2 />}>
                            {'Kindle'}
                        </CardFrameTitle>
                        <CardFrameDescription>
                            {
                                'Sync Kindle books, audiobooks, highlights, and notes from the browser extension.'
                            }
                        </CardFrameDescription>
                    </CardFrameHeader>
                    <Card>
                        <div className="flex flex-col">
                            <Field
                                className={
                                    '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                }
                                data-slot={'setting-row'}
                            >
                                <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                    <div className="min-w-0 flex-1">
                                        <h3 className="text-sm font-medium">
                                            {'Kindle highlights'}
                                        </h3>
                                        <div className="text-sm text-muted-foreground">
                                            {
                                                'Force a sync now instead of waiting for the next scheduled background sync.'
                                            }
                                        </div>
                                        <div className="text-sm text-muted-foreground">
                                            {
                                                <SyncStatus
                                                    taskState={
                                                        state.kindleManualSyncState
                                                    }
                                                    error={
                                                        state.kindleManualSyncError
                                                    }
                                                    fallbackError="Failed to sync Kindle highlights."
                                                    showSuccess={
                                                        hasKindleImportActivated
                                                    }
                                                />
                                            }
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {
                                            <Button
                                                onClick={() =>
                                                    logic.syncOrSetUpKindleImport(
                                                        hasKindleImportActivated,
                                                    )
                                                }
                                                loading={
                                                    state.kindleManualSyncState ===
                                                    'running'
                                                }
                                                disabled={
                                                    state.kindleManualSyncState ===
                                                    'running'
                                                }
                                                variant={'outline'}
                                                size={'sm'}
                                            >
                                                <RotateCwIcon className="shrink-0" />
                                                {state.kindleManualSyncState ===
                                                'running'
                                                    ? hasKindleImportActivated
                                                        ? 'Syncing'
                                                        : 'Opening'
                                                    : hasKindleImportActivated
                                                      ? 'Sync now'
                                                      : 'Set up'}
                                            </Button>
                                        }
                                    </div>
                                </div>
                            </Field>
                        </div>
                    </Card>
                </CardFrame>
            )}
            <XFullSyncNoticeDialog
                context={context}
                open={viewState.isXFullSyncNoticeOpen}
                onClose={viewLogic.closeXFullSyncNotice}
                onEnable={viewLogic.enableXFullSyncFromNotice}
            />
        </>
    )
}
