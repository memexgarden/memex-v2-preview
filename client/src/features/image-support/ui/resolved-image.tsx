import { useContext, type ElementType, type ImgHTMLAttributes } from 'react'
import type { ExtDependencies } from '@/types'
import { ExtUIContext } from '@/ui-scripts/context-provider'
import { isDirectUiSafeImageUrl } from '../allowed-remote-image-hosts'
import { useResolvedImageCandidateWithBgModules } from './use-resolved-image-candidate'

type ResolvedImageBaseProps = {
    src?: string
    bgModules?: ExtDependencies['bgModules']
    maxAgeMs?: number
    component?: ElementType
}

export type ResolvedImageProps = ResolvedImageBaseProps &
    Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'>

function ResolvedImageWithBgModules({
    src,
    bgModules,
    maxAgeMs,
    component: Component = 'img',
    srcSet: _srcSet,
    ...imageProps
}: ResolvedImageProps & { bgModules: ExtDependencies['bgModules'] }) {
    const { resolvedSrc } = useResolvedImageCandidateWithBgModules(
        src,
        bgModules,
        { maxAgeMs },
    )

    return resolvedSrc ? <Component {...imageProps} src={resolvedSrc} /> : null
}

function ResolvedImageWithContext({
    src,
    component: Component = 'img',
    srcSet: _srcSet,
    ...imageProps
}: ResolvedImageProps) {
    return src && isDirectUiSafeImageUrl(src) ? (
        <Component {...imageProps} src={src} />
    ) : src ? (
        <Component {...imageProps} data-image-src={src} />
    ) : null
}

export function ResolvedImage(props: ResolvedImageProps) {
    const context = useContext(ExtUIContext)

    if (props.bgModules != null) {
        return (
            <ResolvedImageWithBgModules
                {...props}
                bgModules={props.bgModules}
            />
        )
    }

    if (context?.bgModules != null) {
        return (
            <ResolvedImageWithBgModules
                {...props}
                bgModules={context.bgModules}
            />
        )
    }

    return <ResolvedImageWithContext {...props} />
}
