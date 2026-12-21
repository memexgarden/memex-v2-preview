import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useMemexEditorRuntime } from './reference-pill-entities'

export function MemexImageView({ node }: Pick<NodeViewProps, 'node'>) {
    const { ResolvedImage } =
        useMemexEditorRuntime().uiCapabilities.imageSupport
    return (
        <NodeViewWrapper data-content-id={node.attrs.contentId}>
            <ResolvedImage
                src={node.attrs.src}
                alt={node.attrs.alt ?? ''}
                title={node.attrs.title ?? undefined}
                width={node.attrs.width ?? undefined}
                height={node.attrs.height ?? undefined}
                className="h-auto max-w-full"
            />
        </NodeViewWrapper>
    )
}
