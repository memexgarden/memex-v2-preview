import type React from 'react'
import {
    Card,
    CardFrame,
    CardFrameAction,
    CardFrameDescription,
    CardFrameHeader,
    CardFrameTitle,
} from '@/features/core/ui/coss/card'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import {
    Field,
    FieldDescription,
    FieldLabel,
} from '@/features/core/ui/coss/field'
import { Separator } from '@/features/core/ui/coss/separator'
import { Spinner } from '@/features/core/ui/coss/spinner'
import Icon from '@/features/icons/icon'
import type { IconKeys } from '@/features/icons/types'
import type { AdminActionMessage } from './self-hosting-admin-logic'

/** The result of an action, as the first row of the section that holds the action. */
function AdminMessage({
    variant,
    message,
}: {
    variant: 'error' | 'success'
    message: string
}) {
    return (
        <>
            <div className="px-6 py-4">
                <Alert
                    role={variant === 'error' ? 'alert' : 'status'}
                    variant={variant}
                >
                    <AlertDescription>{message}</AlertDescription>
                </Alert>
            </div>
            <Separator />
        </>
    )
}

/** One section of the Admin settings page, framed like the other settings sections. */
export function AdminSection({
    id,
    title,
    description,
    icon,
    action,
    actionNames = [],
    error,
    notice,
    children,
}: {
    id: string
    title: string
    description?: React.ReactNode
    /** A logo before the title and the description, as tall as both. */
    icon?: IconKeys
    action?: React.ReactNode
    /** The actions of this section, whose `error` and `notice` it shows. */
    actionNames?: string[]
    error?: AdminActionMessage | null
    notice?: AdminActionMessage | null
    children: React.ReactNode
}) {
    return (
        <CardFrame
            render={<section />}
            id={id}
            tabIndex={-1}
            aria-label={title}
            className="@container/setting-row"
        >
            <CardFrameHeader className="flex @lg/setting-row:grid">
                {icon ? (
                    <div className="flex items-center gap-3">
                        <Icon icon={icon} size={40} />
                        <div className="flex flex-col items-start">
                            <CardFrameTitle
                                render={<h2 />}
                                className="self-start"
                            >
                                {title}
                            </CardFrameTitle>
                            {description && (
                                <CardFrameDescription className="self-start">
                                    {description}
                                </CardFrameDescription>
                            )}
                        </div>
                    </div>
                ) : (
                    <>
                        <CardFrameTitle
                            render={<h2 />}
                            className="self-start @lg/setting-row:self-center"
                        >
                            {title}
                        </CardFrameTitle>
                        {description && (
                            <CardFrameDescription className="self-start @lg/setting-row:self-center">
                                {description}
                            </CardFrameDescription>
                        )}
                    </>
                )}
                {action && (
                    <CardFrameAction className="mt-3 self-start items-center @lg/setting-row:mt-0 @lg/setting-row:self-center">
                        <div className="flex flex-wrap items-center gap-2">
                            {action}
                        </div>
                    </CardFrameAction>
                )}
            </CardFrameHeader>
            <Card>
                <div className="flex flex-col">
                    {error && actionNames.includes(error.action) && (
                        <AdminMessage variant="error" message={error.message} />
                    )}
                    {notice && actionNames.includes(notice.action) && (
                        <AdminMessage
                            variant="success"
                            message={notice.message}
                        />
                    )}
                    {children}
                </div>
            </Card>
        </CardFrame>
    )
}

/** A settings row: title and description on the left, value or control on the right, anything wider below. Keep it out of a `fieldset`: Chrome stops drawing a size container in one. */
export function AdminRow({
    title,
    description,
    value,
    children,
}: {
    title: string
    description?: React.ReactNode
    value?: React.ReactNode
    children?: React.ReactNode
}) {
    return (
        <Field
            className={
                '@container/setting-row mx-6 my-4 min-h-12 justify-center'
            }
            data-slot={'setting-row'}
        >
            <div className="flex w-full flex-col gap-3 @lg/setting-row:flex-row @lg/setting-row:items-center @lg/setting-row:justify-between @lg/setting-row:gap-4 not-last:mb-1">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <FieldLabel>{title}</FieldLabel>
                    {description && (
                        <FieldDescription className="wrap-anywhere">
                            {description}
                        </FieldDescription>
                    )}
                </div>
                {value != null && (
                    <div className="flex flex-wrap items-center gap-2">
                        {value}
                    </div>
                )}
            </div>
            {children}
        </Field>
    )
}

/** The row of a section whose settings are not there: loading, or failed with a retry. */
export function UnloadedRow({
    title,
    error,
    onRetry,
}: {
    title: string
    error: string | null
    onRetry: () => void
}) {
    return (
        <AdminRow
            title={title}
            description={error}
            value={
                error ? (
                    <Button variant="outline" size="sm" onClick={onRetry}>
                        Retry
                    </Button>
                ) : (
                    <Spinner aria-label={`Loading ${title}`} />
                )
            }
        />
    )
}
