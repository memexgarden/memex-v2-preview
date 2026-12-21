/* oxlint-disable typescript/no-require-imports */
const { withAppDelegate, withMainApplication } = require('expo/config-plugins')

// Starts the WebView engine at app launch so it warms up while Hermes boots,
// instead of when the first <WebView> mounts.

const IOS_MARKER = '// memex-webview-prewarm'
const ANDROID_MARKER = '// memex-webview-prewarm'
const IOS_PREWARM_SECONDS = 5

const IOS_IMPORT = 'import WebKit'

const IOS_PROPERTY = `  ${IOS_MARKER}: retains the prewarm WebView for five seconds.
  private var webViewPrewarmer: WKWebView?
`

const IOS_CALL = `    ${IOS_MARKER}
    prewarmWebView()

`

const IOS_METHOD = `  ${IOS_MARKER}: the default configuration shares WebKit's process pool and data store with react-native-webview.
  private func prewarmWebView() {
    let webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
    webView.loadHTMLString("", baseURL: nil)
    webViewPrewarmer = webView
    Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: ${IOS_PREWARM_SECONDS}_000_000_000)
      self?.webViewPrewarmer = nil
    }
  }

`

const ANDROID_IMPORTS = ['android.os.Build', 'android.webkit.WebSettings']

const ANDROID_METHOD = `  ${ANDROID_MARKER}: loads the WebView provider and starts Chromium off the main thread.
  // getDefaultUserAgent goes through WebViewFactory.getProvider() and Chromium's
  // engine startup, and needs no Activity or View. Only the main process may use
  // the WebView data directory, so other processes skip it.
  private fun prewarmWebView() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && Application.getProcessName() != packageName) {
      return
    }
    val context = applicationContext
    Thread({
      try {
        WebSettings.getDefaultUserAgent(context)
      } catch (ignored: Throwable) {
        // No WebView provider installed or it failed to load; the WebView reports it when it mounts.
      }
    }, "MemexWebViewPrewarm").apply {
      isDaemon = true
      start()
    }
  }

`

const ANDROID_CALL = `    ${ANDROID_MARKER}
    prewarmWebView()
`

function insertOrThrow(source, pattern, insert, description) {
    const next = source.replace(pattern, insert)
    if (next === source) {
        throw new Error(`with-webview-prewarm: unable to find ${description}`)
    }
    return next
}

function addIosImport(source) {
    if (/^import WebKit$/m.test(source)) {
        return source
    }
    const imports = [
        ...source.matchAll(/^(?:(?:internal|public|@\w+)\s+)?import \w+.*$/gm),
    ]
    const lastImport = imports[imports.length - 1]
    if (!lastImport) {
        throw new Error('with-webview-prewarm: unable to find Swift imports')
    }
    const end = lastImport.index + lastImport[0].length
    return `${source.slice(0, end)}\n${IOS_IMPORT}${source.slice(end)}`
}

function applyIosWebViewPrewarm(source) {
    if (source.includes(IOS_MARKER)) {
        return addIosImport(source)
    }
    let next = addIosImport(source)
    next = insertOrThrow(
        next,
        /(class AppDelegate: ExpoAppDelegate\b[^\n{]*\{\n)/,
        `$1${IOS_PROPERTY}\n${IOS_METHOD}`,
        'the AppDelegate class',
    )
    next = insertOrThrow(
        next,
        /(\n)([ \t]*return super\.application\(application, didFinishLaunchingWithOptions: launchOptions\))/,
        `$1${IOS_CALL}$2`,
        'the didFinishLaunchingWithOptions return',
    )
    return next
}

function addAndroidImports(source) {
    let next = source
    for (const name of ANDROID_IMPORTS.toReversed()) {
        if (
            new RegExp(`^import ${name.replace(/\./g, '\\.')}$`, 'm').test(next)
        ) {
            continue
        }
        next = insertOrThrow(
            next,
            /(^import android\.app\.Application$)/m,
            `$1\nimport ${name}`,
            'the android.app.Application import',
        )
    }
    return next
}

function applyAndroidWebViewPrewarm(source) {
    if (source.includes(ANDROID_MARKER)) {
        return addAndroidImports(source)
    }
    let next = addAndroidImports(source)
    next = insertOrThrow(
        next,
        /(\n)([ \t]*override fun onCreate\(\) \{\n[ \t]*super\.onCreate\(\)\n)/,
        `$1${ANDROID_METHOD}$2${ANDROID_CALL}`,
        'MainApplication.onCreate()',
    )
    return next
}

module.exports = function withWebViewPrewarm(config) {
    config = withAppDelegate(config, (config) => {
        if (config.modResults.language !== 'swift') {
            throw new Error(
                'with-webview-prewarm: expected a Swift AppDelegate',
            )
        }
        config.modResults.contents = applyIosWebViewPrewarm(
            config.modResults.contents,
        )
        return config
    })

    config = withMainApplication(config, (config) => {
        if (config.modResults.language !== 'kt') {
            throw new Error(
                'with-webview-prewarm: expected a Kotlin MainApplication',
            )
        }
        config.modResults.contents = applyAndroidWebViewPrewarm(
            config.modResults.contents,
        )
        return config
    })

    return config
}

module.exports.applyIosWebViewPrewarm = applyIosWebViewPrewarm
module.exports.applyAndroidWebViewPrewarm = applyAndroidWebViewPrewarm
