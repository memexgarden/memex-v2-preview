import { Fragment } from 'react'
import type { InstanceS3Fields } from '@app/common/features/self-hosting/backup-settings'
import { Input } from '@/features/core/ui/coss/input'
import { Separator } from '@/features/core/ui/coss/separator'
import { AdminRow } from './admin-section'

const S3_FIELDS = [
    { name: 'endpoint', label: 'S3 endpoint', type: 'url' },
    { name: 'bucket', label: 'Bucket', type: 'text' },
    { name: 'region', label: 'Region', type: 'text' },
    { name: 'accessKeyId', label: 'Access key ID', type: 'password' },
    { name: 'secretAccessKey', label: 'Secret access key', type: 'password' },
] as const

export function AdminInputRow({
    label,
    ...input
}: {
    label: string
    type: 'url' | 'text' | 'password'
    value: string
    placeholder?: string
    disabled: boolean
    onChange: (value: string) => void
}) {
    return (
        <AdminRow
            title={label}
            value={
                <div className="min-w-0 flex-1 @min-[32rem]/setting-row:w-70 @min-[32rem]/setting-row:flex-none">
                    <Input
                        size="sm"
                        type={input.type}
                        value={input.value}
                        placeholder={input.placeholder}
                        disabled={input.disabled}
                        required
                        aria-label={label}
                        autoComplete={
                            input.type === 'password'
                                ? 'new-password'
                                : undefined
                        }
                        onChange={(event) =>
                            input.onChange(event.currentTarget.value)
                        }
                    />
                </div>
            }
        />
    )
}

export function S3FieldRows({
    fields,
    disabled,
    onChange,
}: {
    fields: InstanceS3Fields
    disabled: boolean
    onChange: (name: keyof InstanceS3Fields, value: string) => void
}) {
    return S3_FIELDS.map(({ name, label, type }) => (
        <Fragment key={name}>
            <Separator />
            <AdminInputRow
                label={label}
                type={type}
                value={fields[name]}
                disabled={disabled}
                onChange={(value) => onChange(name, value)}
            />
        </Fragment>
    ))
}
