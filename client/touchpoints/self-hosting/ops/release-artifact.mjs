/* global process */

export function currentPlatformTag() {
    if (
        !['darwin', 'linux'].includes(process.platform) ||
        !['arm64', 'x64'].includes(process.arch)
    ) {
        throw new Error(
            `Unsupported native platform ${process.platform}-${process.arch}`,
        )
    }
    return `${process.platform}-${process.arch === 'x64' ? 'amd64' : process.arch}`
}

export function selectReleaseArtifact(release) {
    const artifacts = Array.isArray(release?.artifacts) ? release.artifacts : []
    const platform = currentPlatformTag()
    const match = artifacts.find((artifact) => artifact.platform === platform)
    if (!match?.url || !match?.sha256) {
        throw new Error(
            `Release ${release?.version ?? 'unknown'} does not include a signed native artifact for ${platform}`,
        )
    }
    return match
}
