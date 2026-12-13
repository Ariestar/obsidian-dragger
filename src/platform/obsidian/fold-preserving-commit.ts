import type { EditorView } from '@codemirror/view';
import { applyCommit } from 'md-dragger/adapter/codemirror';
import type { Doc, DocEdit, LineRange } from 'md-dragger/domain';
import type { App, MarkdownView } from 'obsidian';
import { getCodeMirrorView } from './views';

type Fold = { from: number; to: number };
// Optional until the companion engine change is released.
type FoldMove = { sourceDoc: Doc; sourceRanges: LineRange[]; targetStartLine: number };
type FoldEdit = DocEdit & { moved?: FoldMove };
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

export function applyFoldPreservingCommit(app: App, edits: DocEdit[]): void {
    const destination = (edits as FoldEdit[]).find((edit) => edit.moved);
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
    const folded = source && target && moved ? relocateMovedFolds(source[1].getFoldInfo().folds, moved) : [];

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
