export function secureLinkRel(target?: string, rel?: string) {
    return target?.toLowerCase() === '_blank'
        ? Array.from(
              new Set(
                  `${rel ?? ''} noopener noreferrer`
                      .trim()
                      .split(/\s+/)
                      .filter((value) => value.toLowerCase() !== 'opener'),
              ),
          ).join(' ')
        : rel
}
