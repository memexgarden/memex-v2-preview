/* oxlint-disable typescript/no-require-imports */
const fs = require('fs/promises')
const path = require('path')
const {
    IOSConfig,
    withDangerousMod,
    withXcodeProject,
} = require('expo/config-plugins')

const SWIFT_FILE_NAME = 'NativeHostEnvironmentModule.swift'
const OBJC_FILE_NAME = 'NativeHostEnvironmentModule.m'
const GROUP_NAME = 'Memex'
const BRIDGING_HEADER_NAME = 'Memex-Bridging-Header.h'
const RCT_BRIDGE_IMPORT = '#import <React/RCTBridgeModule.h>'

const SWIFT_SOURCE = `import Foundation

@objc(NativeHostEnvironmentModule)
final class NativeHostEnvironmentModule: NSObject {
  @objc
  static func requiresMainQueueSetup() -> Bool {
    false
  }

  @objc
  func constantsToExport() -> [String: Any] {
    [
      "isIOSAppOnMac": {
        if #available(iOS 14.0, *) {
          return ProcessInfo.processInfo.isiOSAppOnMac
        }

        return false
      }(),
    ]
  }
}
`

const OBJC_SOURCE = `#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(NativeHostEnvironmentModule, NSObject)

@end
`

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

    await fs.writeFile(filePath, contents, 'utf8')
}

async function ensureBridgeFilesAsync(platformProjectRoot) {
    const swiftFilePath = path.join(
        platformProjectRoot,
        GROUP_NAME,
        SWIFT_FILE_NAME,
    )
    const objcFilePath = path.join(
        platformProjectRoot,
        GROUP_NAME,
        OBJC_FILE_NAME,
    )
    const bridgingHeaderPath = path.join(
        platformProjectRoot,
        GROUP_NAME,
        BRIDGING_HEADER_NAME,
    )

    await writeFileIfChanged(swiftFilePath, SWIFT_SOURCE)
    await writeFileIfChanged(objcFilePath, OBJC_SOURCE)

    const bridgingHeader = await fs.readFile(bridgingHeaderPath, 'utf8')
    if (!bridgingHeader.includes(RCT_BRIDGE_IMPORT)) {
        await fs.writeFile(
            bridgingHeaderPath,
            `${bridgingHeader.trimEnd()}\n\n${RCT_BRIDGE_IMPORT}\n`,
            'utf8',
        )
    }
}

function ensureSourceFile(project, filePath, targetUuid) {
    if (project.hasFile(filePath)) {
        return
    }

    const groupKey = project.findPBXGroupKey({ name: GROUP_NAME })
    if (!groupKey) {
        throw new Error(`Unable to find Xcode group: ${GROUP_NAME}`)
    }

    project.addSourceFile(filePath, { target: targetUuid }, groupKey)
}

const withNativeHostEnvironmentFiles = (config) =>
    withDangerousMod(config, [
        'ios',
        async (config) => {
            await ensureBridgeFilesAsync(config.modRequest.platformProjectRoot)
            return config
        },
    ])

const withNativeHostEnvironmentXcodeProject = (config) =>
    withXcodeProject(config, (config) => {
        const project = config.modResults
        const targetUuid = project.getFirstTarget().uuid

        IOSConfig.XcodeUtils.ensureGroupRecursively(project, GROUP_NAME)
        ensureSourceFile(
            project,
            path.join(GROUP_NAME, SWIFT_FILE_NAME),
            targetUuid,
        )
        ensureSourceFile(
            project,
            path.join(GROUP_NAME, OBJC_FILE_NAME),
            targetUuid,
        )

        return config
    })

module.exports = function withNativeHostEnvironment(config) {
    config = withNativeHostEnvironmentFiles(config)
    config = withNativeHostEnvironmentXcodeProject(config)
    return config
}
