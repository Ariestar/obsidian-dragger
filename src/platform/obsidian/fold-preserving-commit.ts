import type { EditorView } from '@codemirror/view';
import { applyCommit } from 'md-dragger/adapter/codemirror';
import type { DocEdit } from 'md-dragger/domain';
import type { App, MarkdownView } from 'obsidian';
import { getCodeMirrorView } from './views';

type Fold = { from: number; to: number };
type FoldMove = NonNullable<DocEdit['moved']>;
type FoldInfo = { folds: Fold[]; lines: number };

// Obsidian's source mode exposes its live CM fold state in zero-based lines.
// This API is internal; keep its use isolated and feature-detect both methods.
type FoldMode = {
    getFoldInfo(): FoldInfo;
    applyFoldInfo(info: FoldInfo): void;
};

export function relocateMovedFolds(folds: Fold[], moved: FoldMove): Fold[] {
    const result: Fold[] = [];
    let target = moved.targetStartLine - 1;
    for (const range of moved.sourceRanges) {
        const from = range.startLine - 1;
        const to = range.endLine - 1;
        for (const fold of folds) {
            if (fold.from >= from && fold.to <= to) {
                result.push({ from: target + fold.from - from, to: target + fold.to - from });
            }
        }
        target += to - from + 1;
    }
    return result;
}

// Folds that stay outside the moved lines (for example a collapsed target that is
// not itself moved) keep their text, but their lines shift because the moved blocks
// are reinserted at targetStartLine. CodeMirror drops them when the replaced span
// covers their range, so they are re-added at their new position here.
function relocateUnmovedFolds(folds: Fold[], moved: FoldMove): Fold[] {
    const movedLines = new Set<number>();
    for (const range of moved.sourceRanges) {
        for (let line = range.startLine - 1; line <= range.endLine - 1; line++) movedLines.add(line);
    }
    const insertAt = moved.targetStartLine - 1;
    const toNewLine = (line: number): number => {
        let movedBefore = 0;
        for (const movedLine of movedLines) if (movedLine < line) movedBefore++;
        const unmovedIndex = line - movedBefore;
        return unmovedIndex < insertAt ? unmovedIndex : unmovedIndex + movedLines.size;
    };
    const result: Fold[] = [];
    for (const fold of folds) {
        let crossesMoved = false;
        for (let line = fold.from; line <= fold.to; line++) {
            if (movedLines.has(line)) {
                crossesMoved = true;
                break;
            }
        }
        if (crossesMoved) continue;
        const from = toNewLine(fold.from);
        const to = toNewLine(fold.to);
        // Skip folds that the reinserted block splits apart; they cannot be restored as one range.
        if (to - from === fold.to - fold.from) result.push({ from, to });
    }
    return result;
}

export function applyFoldPreservingCommit(app: App, edits: DocEdit[]): void {
    const destination = edits.find((edit) => edit.moved);
    const moved = destination?.moved;
    const modes = new Map<EditorView, FoldMode>();
    if (moved) {
        for (const leaf of app.workspace.getLeavesOfType('markdown')) {
            if (leaf.view.getViewType?.() !== 'markdown') continue;
            const markdownView = leaf.view as MarkdownView;
            const view = getCodeMirrorView(markdownView);
            const mode = (markdownView as MarkdownView & { currentMode?: Partial<FoldMode> }).currentMode;
            if (view && typeof mode?.getFoldInfo === 'function' && typeof mode.applyFoldInfo === 'function') {
                modes.set(view, mode as FoldMode);
            }
        }
    }
    const source = [...modes].find(([view]) => view.state.doc === moved?.sourceDoc);
    const target = [...modes].find(([view]) => view.state.doc === destination?.doc);
    const folded: Fold[] = [];
    if (source && target && moved) {
        const sourceFolds = source[1].getFoldInfo().folds;
        folded.push(...relocateMovedFolds(sourceFolds, moved));
        // Same-document drops keep the target's unmoved folds in the same coordinate system.
        if (source[0] === target[0]) folded.push(...relocateUnmovedFolds(sourceFolds, moved));
    }

    applyCommit(edits);

    if (!target || folded.length === 0) return;
    const [view, mode] = target;
    try {
        const info = mode.getFoldInfo();
        const folds = [...info.folds];
        for (const fold of folded) {
            if (!folds.some((existing) => existing.from === fold.from && existing.to === fold.to)) folds.push(fold);
        }
        // Preserve folds that CodeMirror already mapped through the transaction.
        mode.applyFoldInfo({ folds, lines: view.state.doc.lines });
    } catch {
        // The text move has already committed. Do not report a failed drop.
        console.error('Dragger: Block moved, but its collapsed state could not be restored.');
    }
}
