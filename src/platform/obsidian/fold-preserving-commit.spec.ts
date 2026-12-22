import { EditorState } from '@codemirror/state';
import type { DocEdit } from 'md-dragger/domain';
import { describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { applyCommit } from 'md-dragger/adapter/codemirror';
import { applyFoldPreservingCommit, relocateMovedFolds } from './fold-preserving-commit';

vi.mock('md-dragger/adapter/codemirror', () => ({ applyCommit: vi.fn() }));

describe('fold preservation', () => {
    it('maps nested folds and disjoint selected ranges without folding unrelated lines', () => {
        const doc = EditorState.create({ doc: 'a\nb\nc\nd\ne\nf\ng' }).doc;
        expect(
            relocateMovedFolds(
                [
                    { from: 0, to: 2 },
                    { from: 1, to: 2 },
                    { from: 3, to: 4 },
                    { from: 5, to: 6 },
                ],
                {
                    sourceDoc: doc,
                    sourceRanges: [
                        { startLine: 1, endLine: 3 },
                        { startLine: 6, endLine: 7 },
                    ],
                    targetStartLine: 10,
                },
            ),
        ).toEqual([
            { from: 9, to: 11 },
            { from: 10, to: 11 },
            { from: 12, to: 13 },
        ]);
    });

    it('restores a moved fold after the text transaction, retaining unrelated folds', () => {
        const state = EditorState.create({ doc: '- parent\n    - child\n- other\n    - other child' });
        const view = { state };
        const mode = {
            getFoldInfo: vi
                .fn()
                .mockReturnValueOnce({
                    folds: [
                        { from: 0, to: 1 },
                        { from: 2, to: 3 },
                    ],
                    lines: 4,
                })
                .mockReturnValueOnce({ folds: [{ from: 0, to: 1 }], lines: 4 }),
            applyFoldInfo: vi.fn(),
        };
        const app = {
            workspace: {
                getLeavesOfType: () => [
                    { view: { getViewType: () => 'markdown', editor: { cm: view }, currentMode: mode } },
                ],
            },
        } as unknown as App;
        const edits = [
            {
                doc: state.doc,
                changes: [
                    { from: 0, to: state.doc.length, insert: '- other\n    - other child\n- parent\n    - child' },
                ],
                moved: { sourceDoc: state.doc, sourceRanges: [{ startLine: 1, endLine: 2 }], targetStartLine: 3 },
            },
        ] satisfies (DocEdit & { moved: unknown })[];
        vi.mocked(applyCommit).mockImplementationOnce(() => {
            view.state = state.update({ changes: edits[0].changes }).state;
        });
        applyFoldPreservingCommit(app, edits);
        expect(mode.applyFoldInfo).toHaveBeenCalledWith({
            folds: [
                { from: 0, to: 1 },
                { from: 2, to: 3 },
            ],
            lines: 4,
        });
        expect(mode.applyFoldInfo.mock.invocationCallOrder[0]).toBeGreaterThan(
            vi.mocked(applyCommit).mock.invocationCallOrder[0],
        );
    });

    it('keeps an unmoved collapsed target folded when a block is dropped above it', () => {
        const state = EditorState.create({ doc: '- a\n- b\n    - b child\n- c' });
        const view = { state };
        const mode = {
            getFoldInfo: vi
                .fn()
                .mockReturnValueOnce({ folds: [{ from: 1, to: 2 }], lines: 4 })
                // CodeMirror drops the collapsed fold because the replaced span covers it.
                .mockReturnValueOnce({ folds: [], lines: 4 }),
            applyFoldInfo: vi.fn(),
        };
        const app = {
            workspace: {
                getLeavesOfType: () => [
                    { view: { getViewType: () => 'markdown', editor: { cm: view }, currentMode: mode } },
                ],
            },
        } as unknown as App;
        const edits = [
            {
                doc: state.doc,
                changes: [{ from: 0, to: state.doc.length, insert: '- a\n- c\n- b\n    - b child' }],
                moved: { sourceDoc: state.doc, sourceRanges: [{ startLine: 4, endLine: 4 }], targetStartLine: 2 },
            },
        ] satisfies (DocEdit & { moved: unknown })[];
        vi.mocked(applyCommit).mockImplementationOnce(() => {
            view.state = state.update({ changes: edits[0].changes }).state;
        });
        applyFoldPreservingCommit(app, edits);
        expect(mode.applyFoldInfo).toHaveBeenCalledWith({ folds: [{ from: 2, to: 3 }], lines: 4 });
    });
});
