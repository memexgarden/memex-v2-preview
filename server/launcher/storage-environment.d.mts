type Environment = Record<string, string | undefined>

export function parseEnvFile(source: string): Environment
export function updateEnvironment(source: string, values: Environment): string
export function buildObjectStorageEnvironment(
    config: {
        storageMode: 'local' | 's3'
        s3Endpoint: string
        s3Bucket: string
        s3Region: string
        s3AccessKeyId: string
        s3SecretAccessKey: string
    },
    currentEnvironment?: Environment,
): Record<string, string>
