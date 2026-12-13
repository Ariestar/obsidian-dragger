// @vitest-environment jsdom
import { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { BlockType, selectOne, type DocEdit } from 'md-dragger/domain';
import type { App } from 'obsidian';
import { TFile } from 'obsidian';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXTERNAL_TARGET_ACTIVE_CLASS } from '../../shared/dom-selectors';
import { createExternalNoteTargets } from './external-note-targets';

function deferred<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function markdownFile(path: string): TFile {
    const file = new TFile();
    file.path = path;
    file.name = path.split('/').at(-1) ?? path;
    file.basename = file.name.replace(/\.md$/i, '');
    file.extension = 'md';
    return file;
}

function internalLink(href: string): HTMLElement {
    const link = document.createElement('a');
    link.className = 'internal-link';
    link.dataset.href = href;
    document.body.appendChild(link);
    return link;
}

function livePreviewLink(className = 'cm-hmd-internal-link'): HTMLElement {
    const wrapper = document.createElement('span');
    wrapper.className = className;
    const text = document.createElement('span');
    text.className = 'cm-underline';
    wrapper.appendChild(text);
    document.body.appendChild(wrapper);
    return text;
}

const sourceDoc = Text.of(['source', '', 'keep']);
const sourceSelection = selectOne({ type: BlockType.Paragraph, lines: { startLine: 1, endLine: 1 } });

function createHarness(options?: {
    source?: () => typeof sourceDoc;
    cachedRead?: (file: TFile) => Promise<string>;
    process?: (file: TFile, update: (current: string) => string) => Promise<string>;
    viewForFile?: (file: TFile) => EditorView | null;
    pointedElement?: Element | null;
    linkpathAtPoint?: () => string | null;
    otherLinkPane?: boolean;
}) {
    const sourceFile = markdownFile('Source.md');
    const targetFile = markdownFile('Target.md');
    let pointedElement: Element | null = options?.pointedElement ?? internalLink('Target');
    const cachedRead = vi.fn(options?.cachedRead ?? (async () => 'target'));
    const process = vi.fn(options?.process ?? (async (_file, update) => update('target')));
    const getFirstLinkpathDest = vi.fn((linkpath: string) =>
        linkpath === 'Target' ? targetFile : linkpath === 'Source' ? sourceFile : null,
    );
    const onPartialMove = vi.fn();
    const applyLiveEdits = vi.fn((_edits: DocEdit[]) => undefined);
    const app = {
        vault: {
            cachedRead,
            process,
            getAbstractFileByPath: (path: string) => (path === sourceFile.path ? sourceFile : null),
        },
        metadataCache: { getFirstLinkpathDest },
    } as unknown as App;
    const dependencies = {
        app,
        sourceFile: () => sourceFile,
        source: () => ({ doc: options?.source?.() ?? sourceDoc, tabSize: 4, indentUnit: 4 }),
        viewForFile: options?.viewForFile ?? (() => null),
        elementAtPoint: () => pointedElement,
        linkContext: () => ({
            file: options?.otherLinkPane ? targetFile : sourceFile,
            linkpath: options?.linkpathAtPoint?.() ?? null,
        }),
        onPartialMove,
        applyLiveEdits,
    };
    const service = createExternalNoteTargets(dependencies);
    return {
        service,
        sourceFile,
        targetFile,
        cachedRead,
        process,
        applyLiveEdits,
        onPartialMove,
        setPointedElement: (element: Element | null) => {
            pointedElement = element;
        },
    };
}

const point = { x: 10, y: 20 };
const context = { selection: sourceSelection };
const flushPromises = () => new Promise<void>((resolve) => queueMicrotask(resolve));

beforeEach(() => {
    document.body.replaceChildren();
});

describe('external note target lifecycle', () => {
    it.each(['cm-hmd-internal-link', 'cm-link'])('claims Live Preview link text with class %s', async (className) => {
        const harness = createHarness({ pointedElement: livePreviewLink(className), linkpathAtPoint: () => 'Target' });

        expect(harness.service.resolve(point, context)).toBeNull();
        await flushPromises();

        expect(harness.service.resolve(point, context)).toMatchObject({ line: 2, parent: null });
    });

    it.each(['file explorer', 'note link', 'heading link'])(
        'uses the source document for a same-note %s drop',
        (target) => {
            const duplicateDoc = Text.of(['another pane']);
            const harness = createHarness({ viewForFile: () => ({ state: { doc: duplicateDoc } }) as EditorView });
            const fileItem = document.createElement('div');
            fileItem.className = 'nav-file-title';
            fileItem.dataset.path = harness.sourceFile.path;
            const element =
                target === 'file explorer' ? fileItem : internalLink(target === 'note link' ? 'Source' : '#Heading');
            harness.setPointedElement(element);

            const position = harness.service.resolve(point, context);

            expect(position?.doc).toBe(sourceDoc);
            expect(position?.line).toBe(sourceDoc.lines + 1);
            expect(element.classList.contains(EXTERNAL_TARGET_ACTIVE_CLASS)).toBe(true);
            expect(harness.cachedRead).not.toHaveBeenCalled();
        },
    );

    it('uses the note in the other pane for a fragment-only link', () => {
        const otherDoc = Text.of(['# Heading', 'other pane']);
        const harness = createHarness({
            pointedElement: livePreviewLink(),
            linkpathAtPoint: () => '#Heading',
            otherLinkPane: true,
            viewForFile: () => ({ state: { doc: otherDoc } }) as EditorView,
        });

        const position = harness.service.resolve(point, context);

        expect(position?.doc).toBe(otherDoc);
        expect(position?.line).toBe(otherDoc.lines + 1);
    });

    it('leaves web links available for ordinary block drops', () => {
        const harness = createHarness({
            pointedElement: livePreviewLink('cm-link'),
            linkpathAtPoint: () => 'https://example.com/',
        });

        expect(harness.service.resolve(point, context)).toBeUndefined();
        expect(harness.cachedRead).not.toHaveBeenCalled();
    });

    it('is handled-invalid while loading and resolves an append position when ready', async () => {
        const read = deferred<string>();
        const harness = createHarness({ cachedRead: () => read.promise });

        expect(harness.service.resolve(point, context)).toBeNull();
        read.resolve('target\nline');
        await flushPromises();

        const position = harness.service.resolve(point, context);
        expect(position).toMatchObject({ line: 3, parent: null });
        expect(document.querySelector('.internal-link')?.classList.contains(EXTERNAL_TARGET_ACTIVE_CLASS)).toBe(true);
    });

    it('discards a completed read after the pointer leaves the target', async () => {
        const read = deferred<string>();
        const harness = createHarness({ cachedRead: () => read.promise });

        expect(harness.service.resolve(point, context)).toBeNull();
        harness.setPointedElement(null);
        expect(harness.service.resolve(point, context)).toBeUndefined();
        read.resolve('stale');
        await flushPromises();

        expect(harness.service.resolve(point, context)).toBeUndefined();
        expect(document.querySelector('.internal-link')?.classList.contains(EXTERNAL_TARGET_ACTIVE_CLASS)).toBe(false);
    });

    it('clears highlighting on clear and destroy', async () => {
        const harness = createHarness();
        harness.service.resolve(point, context);
        await flushPromises();
        harness.service.resolve(point, context);

        harness.service.clear();
        expect(document.querySelector('.internal-link')?.classList.contains(EXTERNAL_TARGET_ACTIVE_CLASS)).toBe(false);
        harness.service.destroy();
    });
});

describe('external note target commit', () => {
    it('persists a rebased destination append before applying source deletion', async () => {
        const order: string[] = [];
        let written = '';
        const harness = createHarness({
            process: async (_file, update) => {
                order.push('destination');
                written = update('newer target text');
                return written;
            },
        });
        harness.applyLiveEdits.mockImplementation(() => order.push('source'));
        harness.service.resolve(point, context);
        await flushPromises();
        const position = harness.service.resolve(point, context);
        if (!position) throw new Error('Expected loaded target position');
        const edits: DocEdit[] = [
            {
                doc: position.doc,
                changes: [{ from: position.doc.length, to: position.doc.length, insert: '\nsource' }],
            },
            { doc: sourceDoc, changes: [{ from: 0, to: 7, insert: '' }] },
        ];

        await harness.service.apply(edits);

        expect(written).toBe('newer target text\n\nsource');
        expect(order).toEqual(['destination', 'source']);
        expect(harness.applyLiveEdits).toHaveBeenCalledWith([edits[1]]);
    });

    it('leaves live source edits unapplied when destination persistence fails', async () => {
        const harness = createHarness({ process: async () => Promise.reject(new Error('disk failure')) });
        harness.service.resolve(point, context);
        await flushPromises();
        const position = harness.service.resolve(point, context);
        if (!position) throw new Error('Expected loaded target position');
        const edits: DocEdit[] = [
            {
                doc: position.doc,
                changes: [{ from: position.doc.length, to: position.doc.length, insert: '\nsource' }],
            },
            { doc: sourceDoc, changes: [{ from: 0, to: sourceDoc.length, insert: '' }] },
        ];

        await expect(harness.service.apply(edits)).rejects.toThrow('disk failure');
        expect(harness.applyLiveEdits).not.toHaveBeenCalled();
    });

    it('leaves both notes intact if the source changes before the vault update', async () => {
        let currentSource = sourceDoc;
        let written = 'target';
        const harness = createHarness({
            source: () => currentSource,
            process: async (_file, update) => {
                currentSource = Text.of(['edited source', '', 'keep']);
                written = update(written);
                return written;
            },
        });
        harness.service.resolve(point, context);
        await flushPromises();
        const position = harness.service.resolve(point, context);
        if (!position) throw new Error('Expected loaded target position');
        const { doc } = position;
        const edits: DocEdit[] = [
            { doc, changes: [{ from: doc.length, to: doc.length, insert: '\n\nsource' }] },
            { doc: sourceDoc, changes: [{ from: 0, to: 8, insert: '' }] },
        ];

        await expect(harness.service.apply(edits)).rejects.toThrow('Drag source changed');
        expect(written).toBe('target');
        expect(harness.applyLiveEdits).not.toHaveBeenCalled();
    });

    it('reports a partial move if the source changes while the destination is being saved', async () => {
        let currentSource = sourceDoc;
        let written = 'target';
        const save = deferred<string>();
        const harness = createHarness({
            source: () => currentSource,
            process: (_file, update) => {
                written = update(written);
                return save.promise;
            },
        });
        harness.service.resolve(point, context);
        await flushPromises();
        const position = harness.service.resolve(point, context);
        if (!position) throw new Error('Expected loaded target position');
        const { doc } = position;
        const edits: DocEdit[] = [
            { doc, changes: [{ from: doc.length, to: doc.length, insert: '\n\nsource' }] },
            { doc: sourceDoc, changes: [{ from: 0, to: 8, insert: '' }] },
        ];
        const result = harness.service.apply(edits);
        currentSource = Text.of(['edited source', '', 'keep']);
        save.resolve(written);

        await expect(result).rejects.toThrow('Blocks were saved to the destination');
        expect(written).toBe('target\n\nsource');
        expect(harness.applyLiveEdits).not.toHaveBeenCalled();
        expect(harness.onPartialMove).toHaveBeenCalledOnce();
    });

    it('delegates edits for live editor targets without vault persistence', () => {
        const liveDoc = Text.of(['open target']);
        const harness = createHarness({ viewForFile: () => ({ state: { doc: liveDoc } }) as EditorView });
        const position = harness.service.resolve(point, context);
        if (!position) throw new Error('Expected live target position');
        const edits: DocEdit[] = [
            { doc: liveDoc, changes: [{ from: liveDoc.length, to: liveDoc.length, insert: '\nsource' }] },
        ];

        harness.service.apply(edits);

        expect(harness.process).not.toHaveBeenCalled();
        expect(harness.applyLiveEdits).toHaveBeenCalledWith(edits);
    });
});
