import {
    Card,
    CardFrame,
    CardFrameDescription,
    CardFrameHeader,
    CardFrameTitle,
    CardPanel,
} from '@/features/core/ui/coss/card'
import { Field } from '@/features/core/ui/coss/field'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import type React from 'react'
import { CircleXIcon } from '@/features/icons'

/** One section of the "Search & activity" page, framed like the other settings sections. */
export function ActivitySection({
    id,
    title,
    description,
    children,
}: {
    id: string
    title: string
    description?: string
    children: React.ReactNode
}) {
    return (
        <CardFrame
            render={<section />}
            id={id}
            tabIndex={-1}
            aria-label={title}
        >
            <CardFrameHeader>
                <CardFrameTitle render={<h2 />}>{title}</CardFrameTitle>
                {description && (
                    <CardFrameDescription>{description}</CardFrameDescription>
                )}
            </CardFrameHeader>
            <Card>
                <CardPanel>
                    <div className="flex flex-col gap-4">{children}</div>
                </CardPanel>
            </Card>
        </CardFrame>
    )
}

export function SectionLoading({ label }: { label: string }) {
    return (
        <output aria-label={label} className="grid w-full gap-2">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-full" />
        </output>
    )
}

export function SectionError({ message }: { message: string }) {
    return (
        <Alert variant="error">
            <CircleXIcon aria-hidden="true" />
            <AlertDescription>{message}</AlertDescription>
        </Alert>
    )
}

/** A settings row with a title, a description and a value, as on the billing page. */
export function ValueRow({
    title,
    description,
    value,
}: {
    title: string
    description?: string
    value: string
}) {
    return (
        <Field
            className={'@container/setting-row min-h-10 w-full justify-center'}
            data-slot={'setting-row'}
        >
            <div className="flex w-full flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-medium">{title}</h3>
                    {description && (
                        <div className="text-sm text-muted-foreground">
                            {description}
                        </div>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    <span className="whitespace-nowrap">{value}</span>
                </div>
            </div>
        </Field>
    )
}
