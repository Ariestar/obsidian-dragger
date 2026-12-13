import { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { applyCommit } from 'md-dragger/adapter/codemirror';
import {
    type BlockSelection,
    type Doc,
    type DocEdit,
    type DropPosition,
    isReject,
    moveTx,
    planMove,
} from 'md-dragger/domain';
import type { Point } from 'md-dragger/runtime';
import type { App, TFile } from 'obsidian';
import {
    EDITOR_MARKDOWN_LINK_SELECTOR,
    EXTERNAL_TARGET_ACTIVE_CLASS,
    FILE_EXPLORER_NOTE_SELECTOR,
    INTERNAL_LINK_SELECTOR,
} from '../../shared/dom-selectors';
import { resolveElementTarget } from './note-drop-target';

type DragSource = { doc: Doc; tabSize: number; indentUnit: number };

type Snapshot = {
    file: TFile;
    doc: Doc;
    text: string;
};

type ClosedNoteTarget = { snapshot: Snapshot; source: DragSource; selection: BlockSelection };

export type ExternalNoteTargetService = {
    resolve(point: Point, context: { selection: BlockSelection }): DropPosition | null | undefined;
    apply(edits: DocEdit[]): Promise<void> | void;
    clear(): void;
    destroy(): void;
};

export type ExternalNoteTargetDependencies = {
    app: App;
    sourceFile(): TFile | null;
    source(): DragSource;
    viewForFile(file: TFile): EditorView | null;
    elementAtPoint(point: Point): Element | null;
    linkContext(element: Element, point: Point): { file: TFile | null; linkpath: string | null };
    onPartialMove(): void;
    applyLiveEdits?: (edits: DocEdit[]) => void;
};

export function createExternalNoteTargets(deps: ExternalNoteTargetDependencies): ExternalNoteTargetService {
    return new ExternalNoteTargets(deps);
}

class ExternalNoteTargets implements ExternalNoteTargetService {
    private activeElement: Element | null = null;
    private activeFile: TFile | null = null;
    private snapshot: Snapshot | null = null;
    private requestToken = 0;
    private loading = false;
    private destroyed = false;
    private readonly targetByDoc = new WeakMap<Doc, ClosedNoteTarget>();

    constructor(private readonly deps: ExternalNoteTargetDependencies) {}

    resolve(point: Point, { selection }: { selection: BlockSelection }): DropPosition | null | undefined {
        if (this.destroyed) return undefined;
        const hit = this.deps.elementAtPoint(point);
        const noteElement = hit?.closest(`${INTERNAL_LINK_SELECTOR}, ${FILE_EXPLORER_NOTE_SELECTOR}`);
        const element = noteElement ?? hit?.closest(EDITOR_MARKDOWN_LINK_SELECTOR);
        if (!element) {
            this.clear();
            return undefined;
        }

        const link = element.matches(FILE_EXPLORER_NOTE_SELECTOR) ? null : this.deps.linkContext(element, point);
        const file = resolveElementTarget(element, link?.file ?? null, this.deps.app, link?.linkpath);
        if (!file) {
            this.clear();
            // CodeMirror uses .cm-link for both vault notes and web links.
            return noteElement ? null : undefined;
        }

        // The same note may be open in more than one pane. Use the source
        // document so CodeMirror can apply the move as one transaction.
        const liveDoc =
            file.path === this.deps.sourceFile()?.path
                ? this.deps.source().doc
                : this.deps.viewForFile(file)?.state.doc;
        if (liveDoc) {
            this.activate(element, file);
            this.snapshot = null;
            this.loading = false;
            return { doc: liveDoc, line: liveDoc.lines + 1, parent: null };
        }

        if (this.activeElement !== element || this.activeFile?.path !== file.path) {
            this.beginSnapshotLoad(element, file);
            return null;
        }
        if (this.snapshot) {
            this.markValid(element);
            this.targetByDoc.set(this.snapshot.doc, { snapshot: this.snapshot, source: this.deps.source(), selection });
            return { doc: this.snapshot.doc, line: this.snapshot.doc.lines + 1, parent: null };
        }
        if (!this.loading) this.beginSnapshotLoad(element, file);
        return null;
    }

    apply(edits: DocEdit[]): Promise<void> | void {
        for (const edit of edits) {
            const target = this.targetByDoc.get(edit.doc);
            if (target) return this.applyToClosedNote(edits, edit, target);
        }
        (this.deps.applyLiveEdits ?? applyCommit)(edits);
    }

    private async applyToClosedNote(
        edits: DocEdit[],
        destinationEdit: DocEdit,
        { snapshot, source, selection }: ClosedNoteTarget,
    ): Promise<void> {
        const liveEdits = edits.filter((edit) => edit !== destinationEdit);

        await this.deps.app.vault.process(snapshot.file, (current) => {
            if (this.destroyed || source.doc !== this.deps.source().doc)
                throw new Error('Drag source changed before the drop was saved');
            if (this.deps.viewForFile(snapshot.file))
                throw new Error('Destination note opened before the drop was saved');
            if (current === snapshot.text) return applyTextChanges(current, destinationEdit);

            const doc = Text.of(current.split('\n'));
            const plan = planMove({
                sourceDoc: source.doc,
                selection,
                position: { doc, line: doc.lines + 1, parent: null },
                tabSize: source.tabSize,
                indentUnit: source.indentUnit,
                mode: liveEdits.length ? 'move' : 'copy',
            });
            if (plan.type === 'reject') throw new Error('Drop could not be replanned: ' + plan.reason);
            const replanned = moveTx({ sourceDoc: source.doc, plan: plan.value });
            if (isReject(replanned)) throw new Error('Drop could not be saved: ' + replanned.reason);
            const targetEdit = replanned.find((edit) => edit.doc === doc);
            if (!targetEdit) throw new Error('Replanned drop has no destination edit');
            return applyTextChanges(current, targetEdit);
        });

        if (liveEdits.length === 0) return;
        const currentSource = this.deps.source().doc;
        if (this.destroyed || liveEdits.some((edit) => edit.doc !== currentSource)) {
            this.deps.onPartialMove();
            throw new Error('Blocks were saved to the destination, but the source changed and was left intact');
        }
        (this.deps.applyLiveEdits ?? applyCommit)(liveEdits);
    }

    clear(): void {
        this.requestToken += 1;
        this.activeElement?.classList.remove(EXTERNAL_TARGET_ACTIVE_CLASS);
        this.activeElement = null;
        this.activeFile = null;
        this.snapshot = null;
        this.loading = false;
    }

    destroy(): void {
        this.clear();
        this.destroyed = true;
    }

    private activate(element: Element, file: TFile): void {
        if (this.activeElement !== element) this.activeElement?.classList.remove(EXTERNAL_TARGET_ACTIVE_CLASS);
        this.activeElement = element;
        this.activeFile = file;
        this.requestToken += 1;
        this.markValid(element);
    }

    private markValid(element: Element): void {
        element.classList.add(EXTERNAL_TARGET_ACTIVE_CLASS);
    }

    private beginSnapshotLoad(element: Element, file: TFile): void {
        this.activeElement?.classList.remove(EXTERNAL_TARGET_ACTIVE_CLASS);
        this.activeElement = element;
        this.activeFile = file;
        this.snapshot = null;
        this.loading = true;
        const token = ++this.requestToken;
        void this.deps.app.vault.cachedRead(file).then(
            (text) => {
                if (this.destroyed || token !== this.requestToken) return;
                if (this.activeElement !== element || this.activeFile?.path !== file.path) return;
                const doc = Text.of(text.split('\n'));
                const snapshot = { file, doc, text };
                this.snapshot = snapshot;
                this.loading = false;
                this.markValid(element);
            },
            () => {
                if (token === this.requestToken) this.loading = false;
            },
        );
    }
}

function applyTextChanges(text: string, edit: DocEdit): string {
    let result = text;
    const changes = [...edit.changes].sort((a, b) => b.from - a.from || b.to - a.to);
    for (const change of changes) {
        result = result.slice(0, change.from) + change.insert + result.slice(change.to);
    }
    return result;
}
