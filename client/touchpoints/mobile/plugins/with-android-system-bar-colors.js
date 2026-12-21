/* oxlint-disable typescript/no-require-imports */
const {
    AndroidConfig,
    withAndroidColors,
    withAndroidColorsNight,
    withAndroidStyles,
} = require('expo/config-plugins')

const LIGHT_BACKGROUND = '#ffffff'
const APP_THEME = 'AppTheme'

function assignStyleValue(styles, name, value, targetApi) {
    return AndroidConfig.Styles.assignStylesValue(styles, {
        add: true,
        parent: {
            name: APP_THEME,
        },
        name,
        value,
        targetApi,
    })
}

module.exports = function withAndroidSystemBarColors(config) {
    config = withAndroidStyles(config, (config) => {
        let styles = config.modResults

        styles = assignStyleValue(
            styles,
            'android:enforceNavigationBarContrast',
            'false',
            '29',
        )
        styles = assignStyleValue(
            styles,
            'android:enforceStatusBarContrast',
            'false',
            '29',
        )
        styles = assignStyleValue(
            styles,
            'android:statusBarColor',
            LIGHT_BACKGROUND,
        )
        styles = assignStyleValue(
            styles,
            'android:navigationBarColor',
            LIGHT_BACKGROUND,
        )
        styles = assignStyleValue(
            styles,
            'android:windowLightStatusBar',
            'true',
        )
        styles = assignStyleValue(
            styles,
            'android:windowLightNavigationBar',
            'true',
            '27',
        )

        config.modResults = styles
        return config
    })

    config = withAndroidColors(config, (config) => {
        for (const name of [
            'splashscreen_background',
            'activityBackground',
            'colorPrimaryDark',
        ]) {
            config.modResults = AndroidConfig.Colors.setColorItem(
                {
                    $: { name },
                    _: LIGHT_BACKGROUND,
                },
                config.modResults,
            )
        }
        return config
    })

    config = withAndroidColorsNight(config, (config) => {
        for (const name of [
            'splashscreen_background',
            'activityBackground',
            'colorPrimaryDark',
        ]) {
            config.modResults = AndroidConfig.Colors.setColorItem(
                {
                    $: { name },
                    _: LIGHT_BACKGROUND,
                },
                config.modResults,
            )
        }
        return config
    })

    return config
}
