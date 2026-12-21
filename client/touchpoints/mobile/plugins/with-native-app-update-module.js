/* oxlint-disable typescript/no-require-imports */
const fs = require('fs/promises')
const path = require('path')
const { withDangerousMod } = require('expo/config-plugins')

const TEMPLATE_DIR_NAME = 'native-app-update'
const ANDROID_PACKAGE_PATH = path.join('garden', 'memex', 'mobile')
const ANDROID_KOTLIN_FILE_NAMES = [
    'NativeAppUpdateModule.kt',
    'NativeAppUpdatePackage.kt',
]
const PLAY_APP_UPDATE_DEPENDENCY =
    'implementation("com.google.android.play:app-update:2.1.0")'

async function copyFileIfChanged(sourcePath, targetPath) {
    const contents = await fs.readFile(sourcePath, 'utf8')
    let existing = null

    try {
        existing = await fs.readFile(targetPath, 'utf8')
    } catch {
        existing = null
    }

    if (existing === contents) {
        return
    }

    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    await fs.writeFile(targetPath, contents, 'utf8')
}

async function ensureAndroidPackageRegistration(mainApplicationPath) {
    const source = await fs.readFile(mainApplicationPath, 'utf8')
    let next = source

    if (!next.includes('add(NativeAppUpdatePackage())')) {
        const packageListPattern =
            /(packageList\s*=\s*\n\s*PackageList\(this\)\.packages\.apply\s*\{\n)/
        next = next.replace(
            packageListPattern,
            `$1        add(NativeAppUpdatePackage())\n`,
        )
    }

    if (!next.includes('add(NativeAppUpdatePackage())')) {
        throw new Error(
            `Unable to register NativeAppUpdatePackage in ${mainApplicationPath}`,
        )
    }

    if (next !== source) {
        await fs.writeFile(mainApplicationPath, next, 'utf8')
    }
}

async function ensureAndroidPlayCoreDependency(buildGradlePath) {
    const source = await fs.readFile(buildGradlePath, 'utf8')
    if (source.includes(PLAY_APP_UPDATE_DEPENDENCY)) {
        return
    }

    const next = source.replace(
        /(dependencies\s*\{\n)/,
        `$1    ${PLAY_APP_UPDATE_DEPENDENCY}\n`,
    )

    if (next === source) {
        throw new Error(
            `Unable to add Play app-update dependency in ${buildGradlePath}`,
        )
    }

    await fs.writeFile(buildGradlePath, next, 'utf8')
}

async function ensureAndroidFilesAsync(projectRoot, platformProjectRoot) {
    const sourceAndroidDir = path.join(
        projectRoot,
        'plugins',
        TEMPLATE_DIR_NAME,
        'android',
    )
    const targetPackageDir = path.join(
        platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        ANDROID_PACKAGE_PATH,
    )

    for (const fileName of ANDROID_KOTLIN_FILE_NAMES) {
        await copyFileIfChanged(
            path.join(sourceAndroidDir, fileName),
            path.join(targetPackageDir, fileName),
        )
    }

    await ensureAndroidPackageRegistration(
        path.join(targetPackageDir, 'MainApplication.kt'),
    )
    await ensureAndroidPlayCoreDependency(
        path.join(platformProjectRoot, 'app', 'build.gradle'),
    )
}

module.exports = function withNativeAppUpdateModule(config) {
    return withDangerousMod(config, [
        'android',
        async (config) => {
            await ensureAndroidFilesAsync(
                config.modRequest.projectRoot,
                config.modRequest.platformProjectRoot,
            )
            return config
        },
    ])
}
