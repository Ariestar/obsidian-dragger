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
    if (!source || !target || !destination || !moved) {
        applyCommit(edits);
        return;
    }
    const [view, mode] = target;
    const before = view.state;
    const foldsBefore = source[1].getFoldInfo().folds;
    const folded = relocateMovedFolds(foldsBefore, moved);

    applyCommit(edits);

    try {
        if (source[0] === view && foldsBefore.length > 0) {
            // Map stationary folds through the actual edits, including removed blank lines.
            const changes = before.changes(destination.changes);
            for (const fold of foldsBefore) {
                if (moved.sourceRanges.some((r) => r.startLine <= fold.to + 1 && r.endLine >= fold.from + 1)) continue;
                const start = before.doc.line(fold.from + 1).from;
                const end = before.doc.line(fold.to + 1).to;
                const from = view.state.doc.lineAt(changes.mapPos(start, 1)).number - 1;
                const to = view.state.doc.lineAt(changes.mapPos(end, -1)).number - 1;
                if (to - from === fold.to - fold.from) folded.push({ from, to });
            }
        }
        if (!folded.length) return;
        const info = mode.getFoldInfo();
        // Preserve the range CodeMirror retained for each folded header.
        const folds = new Map(info.folds.map((fold) => [fold.from, fold]));
        const retained = folds.size;
        for (const fold of folded) {
            if (!folds.has(fold.from)) folds.set(fold.from, fold);
        }
        if (folds.size !== retained) mode.applyFoldInfo({ folds: [...folds.values()], lines: view.state.doc.lines });
    } catch {
        // The text move has already committed. Do not report a failed drop.
        console.error('Dragger: Block moved, but its collapsed state could not be restored.');
    }
}
