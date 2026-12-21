export function compiledEntrypoint(name, local = false) {
    return `./functions/_shared/compiled/${name}/${local ? 'local' : 'index'}.js`
}
