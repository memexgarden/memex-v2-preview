/* oxlint-disable typescript/no-require-imports */
const { withGradleProperties } = require('expo/config-plugins')

const GRADLE_JVM_ARGS = '-Xmx4096m -XX:MaxMetaspaceSize=1024m'
const KOTLIN_DAEMON_JVM_OPTIONS = '-Xmx2048m,-XX:MaxMetaspaceSize=512m'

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

module.exports = function withAndroidBuildMemory(config) {
    return withGradleProperties(config, (config) => {
        config.modResults = setGradleProperty(
            config.modResults,
            'org.gradle.jvmargs',
            GRADLE_JVM_ARGS,
        )
        config.modResults = setGradleProperty(
            config.modResults,
            'kotlin.daemon.jvm.options',
            KOTLIN_DAEMON_JVM_OPTIONS,
        )
        config.modResults = setGradleProperty(
            config.modResults,
            'org.gradle.daemon',
            'false',
        )
        config.modResults = setGradleProperty(
            config.modResults,
            'org.gradle.vfs.watch',
            'false',
        )

        return config
    })
}
