const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Only service-created paths and the paths bound into signed uploads establish
// ownership. Canonical PDF names describe shared content, not a user.
export function classifyUserFile(bucket, name) {
    if (bucket !== 'images' && bucket !== 'pdf-assets') return null
    const [root, second, third, fourth] = name.split('/')
    if (root === 'pending' && UUID.test(second)) {
        return { userId: second.toLowerCase(), kind: 'pdf' }
    }
    if (UUID.test(root) && second === `${root}.pdf` && !third) {
        return { userId: null, kind: 'pdf' }
    }
    if (bucket !== 'images' || root !== 'images') return null
    if (UUID.test(second))
        return { userId: second.toLowerCase(), kind: 'image' }
    if ((second === 'avatars' || second === 'banners') && third === 'memex') {
        if (UUID.test(fourth)) {
            return {
                userId: fourth.toLowerCase(),
                kind: second === 'avatars' ? 'avatar' : 'banner',
            }
        }
    }
    return null
}

export function userFilePrefixes(userId) {
    return [
        `images/images/${userId}/`,
        `images/images/avatars/memex/${userId}/`,
        `images/images/banners/memex/${userId}/`,
        `pdf-assets/pending/${userId}/`,
        `images/pending/${userId}/`,
    ]
}
