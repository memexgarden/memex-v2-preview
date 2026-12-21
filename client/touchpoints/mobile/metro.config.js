/* oxlint-disable typescript/no-require-imports */
const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')

const projectRoot = __dirname
const config = getDefaultConfig(projectRoot)

config.resolver = config.resolver ?? {}
config.resolver.extraNodeModules = {
    ...(config.resolver.extraNodeModules ?? {}),
    '~': path.resolve(projectRoot, 'src'),
}

// Workspace sources resolve through the template's aliases: `@app/common`
// for common/src and `@/` for client/src (the shared UI foundation).
const workspaceAliases = [
    ['@app/common/', path.resolve(projectRoot, '../../../common/src') + '/'],
    ['@/', path.resolve(projectRoot, '../../src') + '/'],
]
const previousResolveRequest = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, moduleName, platform) => {
    const alias = workspaceAliases.find(([prefix]) =>
        moduleName.startsWith(prefix),
    )
    const resolvedName = alias
        ? alias[1] + moduleName.slice(alias[0].length)
        : moduleName
    // Template ESM .js specifiers point at TypeScript workspace sources.
    const sourcePath = resolvedName.startsWith('.')
        ? path.resolve(path.dirname(context.originModulePath), resolvedName)
        : resolvedName
    const workspaceSource = [
        path.resolve(projectRoot, 'src') + path.sep,
        path.resolve(projectRoot, '../../../common/src') + path.sep,
        path.resolve(projectRoot, '../../src') + path.sep,
    ].some((root) => sourcePath.startsWith(root))
    const fs = require('fs')
    const typescriptPath =
        workspaceSource &&
        sourcePath.endsWith('.js') &&
        !fs.existsSync(sourcePath)
            ? ['.ts', '.tsx']
                  .map((ext) => sourcePath.slice(0, -3) + ext)
                  .find((candidate) => fs.existsSync(candidate))
            : undefined
    const modulePath = typescriptPath ?? resolvedName
    return previousResolveRequest
        ? previousResolveRequest(context, modulePath, platform)
        : context.resolveRequest(context, modulePath, platform)
}

config.transformer = config.transformer ?? {}
const previousGetTransformOptions = config.transformer.getTransformOptions
config.transformer.getTransformOptions = async (...args) => {
    const previousOptions = previousGetTransformOptions
        ? await previousGetTransformOptions(...args)
        : {}

    return {
        ...previousOptions,
        transform: {
            ...(previousOptions.transform ?? {}),
            // DOM bundles must initialize styled components before React renders.
            inlineRequires: args[1]?.platform !== 'web',
        },
    }
}

config.watcher = config.watcher ?? {}
config.watcher.blockList = [
    ...(config.watcher.blockList ?? []),
    /.*[\\/]__tests__[\\/].*/,
    /.*\.(test|spec)\.[tj]sx?$/,
]

module.exports = config
