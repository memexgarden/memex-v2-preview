/* oxlint-disable typescript/no-require-imports */
const fs = require('fs/promises')
const path = require('path')
const { withDangerousMod } = require('expo/config-plugins')

const MODULAR_HEADERS_LINE = 'use_modular_headers!'

async function ensureModularHeaders(podfilePath) {
    const contents = await fs.readFile(podfilePath, 'utf8')

    if (contents.includes(MODULAR_HEADERS_LINE)) {
        return
    }

    const platformLineMatch = contents.match(/^platform :ios[^\n]*\n/m)
    if (!platformLineMatch) {
        throw new Error(
            `Unable to locate the iOS platform declaration in ${podfilePath}`,
        )
    }

    const platformLine = platformLineMatch[0]
    const next = contents.replace(
        platformLine,
        `${platformLine}${MODULAR_HEADERS_LINE}\n`,
    )
    await fs.writeFile(podfilePath, next, 'utf8')
}

const withIosModularHeadersMod = (config) =>
    withDangerousMod(config, [
        'ios',
        async (config) => {
            const podfilePath = path.join(
                config.modRequest.platformProjectRoot,
                'Podfile',
            )
            await ensureModularHeaders(podfilePath)
            return config
        },
    ])

module.exports = function withIosModularHeaders(config) {
    return withIosModularHeadersMod(config)
}
