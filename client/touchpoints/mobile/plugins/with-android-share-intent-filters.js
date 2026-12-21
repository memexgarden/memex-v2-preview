/* oxlint-disable typescript/no-require-imports */
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins')

const ACTION_SEND = 'android.intent.action.SEND'
const ACTION_SEND_MULTIPLE = 'android.intent.action.SEND_MULTIPLE'
const CATEGORY_DEFAULT = 'android.intent.category.DEFAULT'

function asArray(value) {
    if (Array.isArray(value)) {
        return value
    }

    if (value == null) {
        return []
    }

    return [value]
}

function unique(values) {
    return [...new Set(values.filter(Boolean))]
}

function getIntentFilterActionNames(intentFilter) {
    return asArray(intentFilter.action)
        .map((action) => action?.$?.['android:name'])
        .filter(Boolean)
}

function getIntentFilterCategoryNames(intentFilter) {
    return asArray(intentFilter.category)
        .map((category) => category?.$?.['android:name'])
        .filter(Boolean)
}

function getIntentFilterData(intentFilter) {
    return asArray(intentFilter.data)
        .map((entry) => entry?.$)
        .filter(Boolean)
}

function isManagedShareIntentFilter(intentFilter) {
    const actionNames = getIntentFilterActionNames(intentFilter)
    const categoryNames = getIntentFilterCategoryNames(intentFilter)
    const data = getIntentFilterData(intentFilter)

    if (
        actionNames.length !== 1 ||
        ![ACTION_SEND, ACTION_SEND_MULTIPLE].includes(actionNames[0])
    ) {
        return false
    }

    if (!categoryNames.includes(CATEGORY_DEFAULT) || data.length === 0) {
        return false
    }

    return data.every((entry) => {
        const entryKeys = Object.keys(entry)
        return (
            entryKeys.length === 1 &&
            typeof entry['android:mimeType'] === 'string'
        )
    })
}

function buildShareIntentFilter({ action, mimeType }) {
    return {
        action: [{ $: { 'android:name': action } }],
        category: [{ $: { 'android:name': CATEGORY_DEFAULT } }],
        data: [{ $: { 'android:mimeType': mimeType } }],
    }
}

module.exports = function withAndroidShareIntentFilters(config, props = {}) {
    return withAndroidManifest(config, (config) => {
        const mainActivity = AndroidConfig.Manifest.getMainActivityOrThrow(
            config.modResults,
        )
        const existingIntentFilters = asArray(mainActivity['intent-filter'])
        const singleIntentFilters = unique(
            props.androidIntentFilters ?? ['text/*'],
        )
        const multiIntentFilters = unique(props.androidMultiIntentFilters ?? [])

        mainActivity.$ = {
            ...mainActivity.$,
            'android:launchMode': props.androidLaunchMode ?? 'singleTask',
        }

        mainActivity['intent-filter'] = existingIntentFilters
            .filter((intentFilter) => !isManagedShareIntentFilter(intentFilter))
            .concat(
                singleIntentFilters.map((mimeType) =>
                    buildShareIntentFilter({
                        action: ACTION_SEND,
                        mimeType,
                    }),
                ),
                multiIntentFilters.map((mimeType) =>
                    buildShareIntentFilter({
                        action: ACTION_SEND_MULTIPLE,
                        mimeType,
                    }),
                ),
            )

        return config
    })
}
