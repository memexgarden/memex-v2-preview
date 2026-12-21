export type InstanceStorageMode = 'local' | 's3'

export type InstanceStorageSettings = {
    mode: InstanceStorageMode
    endpoint: string
    bucket: string
    region: string
    editable: boolean
    restartRequired: boolean
}

export type InstanceStorageUpdate =
    | { mode: 'local' }
    | {
          mode: 's3'
          endpoint: string
          bucket: string
          region: string
          accessKeyId: string
          secretAccessKey: string
      }
