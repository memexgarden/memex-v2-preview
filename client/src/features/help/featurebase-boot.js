;(function () {
    function getUserData() {
        const dataElement = document.getElementById('memex-featurebase-data')
        if (dataElement && dataElement.textContent) {
            try {
                return JSON.parse(dataElement.textContent)
            } catch (e) {
                console.error('Failed to parse Memex user data', e)
                return {}
            }
        }
        return {}
    }

    function bootFeaturebase(userData) {
        if (typeof window.Featurebase !== 'function') {
            setTimeout(function () {
                bootFeaturebase(userData)
            }, 100)
            return
        }

        const config = {
            appId: '6408b5f20150ae0863d81dd8',
            hideDefaultLauncher: false,
            subscribedToChangelog: true,
        }

        if (userData) {
            if (userData.id) config.userId = userData.id
            if (userData.email) config.email = userData.email
            if (userData.featurebaseJwtToken)
                config.featurebaseJwt = userData.featurebaseJwtToken
        }

        const theme =
            window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches
                ? 'dark'
                : 'light'
        config.theme = theme
        config.language = 'en'

        window.Featurebase('boot', config)
    }

    function showFeaturebase() {
        if (typeof window.Featurebase === 'function') {
            window.Featurebase('show')
        } else {
            console.error('Featurebase SDK not loaded')
        }
    }

    function hideFeaturebase() {
        if (typeof window.Featurebase === 'function') {
            window.Featurebase('hide')
        } else {
            console.error('Featurebase SDK not loaded')
        }
    }

    window.bootFeaturebase = bootFeaturebase
    window.showFeaturebase = showFeaturebase
    window.hideFeaturebase = hideFeaturebase

    setTimeout(function () {
        const userData = getUserData()
        bootFeaturebase(userData)
    }, 500)
})()
