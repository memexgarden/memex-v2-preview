import type { InstanceStorageUpdate } from './storage-settings'

export type InstanceS3Fields = Omit<
    Extract<InstanceStorageUpdate, { mode: 's3' }>,
    'mode'
>

/** `off` until an admin picks where backups go. */
export type InstanceBackupMode = 'off' | 'folder' | 's3'

export type InstanceBackupSettings = {
    mode: InstanceBackupMode
    folder: string
    endpoint: string
    bucket: string
    region: string
    /** False when the hosting platform takes care of backups. */
    editable: boolean
    /** False when files are in external storage, which the archives leave out. */
    includesFiles: boolean
}

export type InstanceBackupUpdate =
    | { mode: 'off' }
    | { mode: 'folder'; folder: string }
    | ({ mode: 's3' } & InstanceS3Fields)
