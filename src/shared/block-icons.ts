import { type Block, BlockType, type LineMarker } from 'md-dragger/domain';

/** One icon per block kind, shared by the handle badge and the conversion menu. */
export const BLOCK_TYPE_ICONS: Record<BlockType, string> = {
    [BlockType.Paragraph]: 'pilcrow',
    [BlockType.Heading]: 'heading',
    [BlockType.ListItem]: 'list',
    [BlockType.Blockquote]: 'quote',
    [BlockType.CodeBlock]: 'code',
    [BlockType.Table]: 'table',
    [BlockType.MathBlock]: 'sigma',
    [BlockType.Callout]: 'message-square',
    [BlockType.Comment]: 'message-square-dashed',
    [BlockType.HorizontalRule]: 'minus',
    [BlockType.Unknown]: 'pilcrow',
};

/** The icon for a detected block, including its line marker's variants. */
export function blockIcon(block: Block & { marker?: LineMarker | null }): string {
    const marker = block.marker;
    if (marker?.kind === 'heading') return `heading-${marker.level}`;
    if (marker?.kind === 'list') {
        if (marker.checked !== undefined) return 'list-checks';
        if (marker.markerType === 'ordered') return 'list-ordered';
    }
    if (marker?.kind === 'fence' && marker.fence !== 'math') {
        return marker.fence === 'comment' ? BLOCK_TYPE_ICONS[BlockType.Comment] : BLOCK_TYPE_ICONS[BlockType.CodeBlock];
    }
    return BLOCK_TYPE_ICONS[block.type];
}
