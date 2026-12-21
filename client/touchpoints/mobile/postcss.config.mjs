// Expo processes CSS imports in web bundles, such as Expo DOM components,
// through PostCSS. Tailwind builds the shared UI CSS there.
export default {
    plugins: {
        '@tailwindcss/postcss': {},
    },
}
