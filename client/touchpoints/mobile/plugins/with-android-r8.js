/* oxlint-disable typescript/no-require-imports */
const fs = require('fs/promises')
const path = require('path')
const {
    withDangerousMod,
    withGradleProperties,
} = require('expo/config-plugins')

const RULES_START = '# >>> memex-r8 (managed by plugins/with-android-r8.js) >>>'
const RULES_END = '# <<< memex-r8 <<<'

// Only rules that no dependency already ships. Already covered elsewhere:
// - NativeAppUpdateModule (plugins/native-app-update): React Native's consumer
//   rules keep every `NativeModule` implementation with all members.
// - @JavascriptInterface bridges (react-native-webview, @expo/dom-webview):
//   AGP's default proguard-android.txt keeps those methods.
// - Expo modules, records and views (expo-share-intent, @expo/dom-webview,
//   expo-updates): expo-modules-core and expo-updates consumer rules.
// - Hermes, JNI and TurboModules: React Native's consumer rules.
// - Play app-update, play-services-auth, RevenueCat and Sentry: the Maven
//   AARs ship their own consumer rules.
const RULES_BODY = `# Keep file names and line numbers in native stack traces sent to Sentry.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile`

// React Native resolves bundled JS image and raw assets at runtime with
// Resources.getIdentifier(name), so the resource shrinker cannot see them.
const RESOURCE_KEEP_FILE_NAME = 'memex_resource_keep.xml'
const RESOURCE_KEEP_CONTENTS = `<?xml version="1.0" encoding="utf-8"?>
<!-- Managed by plugins/with-android-r8.js. React Native loads bundled JS assets by name. -->
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@drawable/*,@raw/*" />
`

function setGradleProperty(properties, key, value) {
    const existingProperty = properties.find((property) => property.key === key)

    if (existingProperty) {
        existingProperty.value = value
        return properties
    }

    properties.push({
        type: 'property',
        key,
        value,
    })

    return properties
}

function applyMemexRules(source) {
    const block = `${RULES_START}\n${RULES_BODY}\n${RULES_END}`
    const start = source.indexOf(RULES_START)
    const end = source.indexOf(RULES_END)

    if (start !== -1 && end > start) {
        return (
            source.slice(0, start) +
            block +
            source.slice(end + RULES_END.length)
        )
    }

    return `${source.trimEnd()}\n\n${block}\n`
}

async function writeFileIfChanged(filePath, contents) {
    let existing = null

    try {
        existing = await fs.readFile(filePath, 'utf8')
    } catch {
        existing = null
    }

    if (existing === contents) {
        return
    }

    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, contents, 'utf8')
}

async function ensureAndroidR8FilesAsync(platformProjectRoot) {
    const proguardRulesPath = path.join(
        platformProjectRoot,
        'app',
        'proguard-rules.pro',
    )
    const source = await fs.readFile(proguardRulesPath, 'utf8')
    await writeFileIfChanged(proguardRulesPath, applyMemexRules(source))

    await writeFileIfChanged(
        path.join(
            platformProjectRoot,
            'app',
            'src',
            'main',
            'res',
            'raw',
            RESOURCE_KEEP_FILE_NAME,
        ),
        RESOURCE_KEEP_CONTENTS,
    )
}

const withAndroidR8GradleProperties = (config) =>
    withGradleProperties(config, (config) => {
        config.modResults = setGradleProperty(
            config.modResults,
            'android.enableMinifyInReleaseBuilds',
            'true',
        )
        config.modResults = setGradleProperty(
            config.modResults,
            'android.enableShrinkResourcesInReleaseBuilds',
            'true',
        )

        return config
    })

const withAndroidR8Files = (config) =>
    withDangerousMod(config, [
        'android',
        async (config) => {
            await ensureAndroidR8FilesAsync(
                config.modRequest.platformProjectRoot,
            )
            return config
        },
    ])

module.exports = function withAndroidR8(config) {
    config = withAndroidR8GradleProperties(config)
    config = withAndroidR8Files(config)
    return config
}
