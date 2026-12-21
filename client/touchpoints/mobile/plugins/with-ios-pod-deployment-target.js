/* oxlint-disable typescript/no-require-imports */
const fs = require('fs/promises')
const path = require('path')
const { withDangerousMod } = require('expo/config-plugins')

const MARKER = '# memex: raise pod deployment targets'

// Xcode rejects pods that declare an iOS version older than it supports, so
// raise every such pod target to the app's own deployment target.
const RUBY_SNIPPET = `    ${MARKER}
    app_deployment_target = podfile_properties['ios.deploymentTarget'] || '16.4'
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |build_configuration|
        current = build_configuration.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        if current && Gem::Version.new(current) < Gem::Version.new(app_deployment_target)
          build_configuration.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = app_deployment_target
        end
      end
    end
`

async function ensurePodDeploymentTarget(podfilePath) {
    const contents = await fs.readFile(podfilePath, 'utf8')

    if (contents.includes(MARKER)) {
        return
    }

    // After react_native_post_install, so its settings cannot lower them again.
    const postInstallCall = /^ *react_native_post_install\([\s\S]*?^ *\)\n/m
    const match = contents.match(postInstallCall)
    if (!match) {
        throw new Error(
            `Unable to locate react_native_post_install in ${podfilePath}`,
        )
    }

    const next = contents.replace(
        postInstallCall,
        () => `${match[0]}\n${RUBY_SNIPPET}`,
    )
    await fs.writeFile(podfilePath, next, 'utf8')
}

module.exports = function withIosPodDeploymentTarget(config) {
    return withDangerousMod(config, [
        'ios',
        async (config) => {
            const podfilePath = path.join(
                config.modRequest.platformProjectRoot,
                'Podfile',
            )
            await ensurePodDeploymentTarget(podfilePath)
            return config
        },
    ])
}
