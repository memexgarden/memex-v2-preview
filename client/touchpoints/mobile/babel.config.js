module.exports = function (api) {
    api.cache(true)
    return {
        presets: [
            [
                'babel-preset-expo',
                {
                    reanimated: false,
                    worklets: false,
                },
            ],
        ],
        overrides: [
            {
                test: (filename) => filename?.endsWith('.ts') === true,
                plugins: [
                    [
                        '@babel/plugin-transform-typescript',
                        {
                            allowDeclareFields: true,
                            allowNamespaces: true,
                        },
                    ],
                ],
            },
        ],
    }
}
