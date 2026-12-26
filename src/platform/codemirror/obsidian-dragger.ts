import { editorInfoField, setIcon, type App } from 'obsidian';
import { EditorState, type Range, StateField, type Extension } from '@codemirror/state';
import {
    Decoration,
    Direction,
    EditorView,
    ViewPlugin,
    type DecorationSet,
    type ViewUpdate,
    WidgetType,
} from '@codemirror/view';
import {
    HANDLE_CLASS,
    clearDragInteraction,
    setDragSelection,
    mdDragger,
    dragTransitionEffect,
    dropSeamDecoration,
    elementTarget,
    lineAtPoint,
    scrollPort,
    seamOffset,
    sourceHighlightDecoration,
    sourceLineFromInput as handleSourceLineFromInput,
    type CodeMirrorGeometryOptions,
    type GutterBlock,
    type MdDraggerCodeMirrorOptions,
} from 'md-dragger/adapter/codemirror';
import {
    type Block,
    BlockType,
    type BlockSelection,
    type Doc,
    detectBlock,
    isLineNumberInRanges,
    selectBlocks,
    selectBlocksInLineRanges,
    selectionLineRanges,
    selectOne,
    type DropPosition,
    type LineRange,
} from 'md-dragger/domain';
import { dragSelectionDoc, dropSeamState, selectionFromOutputs, type PipelineResult } from 'md-dragger/runtime';
import { autoScroll } from 'md-dragger/runtime/modules';
import {
    CARD_EDITOR_ATTR,
    DRAGGING_BODY_CLASS,
    DRAGGING_COPY_BODY_CLASS,
    MOBILE_GESTURE_LOCK_CLASS,
    ROOT_EDITOR_CLASS,
    SELECTION_GRIP_CLASS,
} from '../../shared/dom-selectors';
import { blockIcon } from '../../shared/block-icons';

import { ExternalNoteTargets } from '../obsidian/external-note-targets';
import { applyFoldPreservingCommit } from '../obsidian/fold-preserving-commit';
import { getCodeMirrorView, getCodeMirrorViewForFile, getMarkdownViewAtElement } from '../obsidian/views';
import { internalLinkpathAtOffset } from '../obsidian/note-drop-target';
import { nativeBlockSelection } from './native-block-selection';

/** Minimal plugin surface used by the editor extension. */
export type ObsidianDraggerHost = {
    app: App;
    settings: {
        enableMultiLineSelection: boolean;
        mouseRangeSelectLongPressMs: number;
        mobileDragLongPressMs: number;
        enableMobileTextLongPressDrag: boolean;
        autoScrollEdgeZonePx: number;
        autoScrollMaxSpeedPx: number;
        handleGutterPosition: 'left' | 'right';
    };
    isMobilePlatform(): boolean;
    isMobileDragModeEnabled(): boolean;
    onMobileDragModeChange(listener: (enabled: boolean) => void): () => void;
    notifyDragDrop(): void;
    notifyPartialDrop(): void;
    openBlockMenu(view: EditorView, event: MouseEvent | PointerEvent, lineNumber: number): void;
    /** Puts the settings' body classes, attributes, and CSS variables on documents hosting Dragger editors. */
    settingsPresenter: { presentIn(doc: Document): void };
};

/**
 * Obsidian host: mdDragger + paint/shell only.
 */
// Source-mode list indent: 4 columns per level (Obsidian default).
const LIST_INDENT_UNIT = 4;

export function dragHandleExtension(plugin: ObsidianDraggerHost): Extension {
    const serviceByView = new WeakMap<EditorView, ExternalNoteTargets>();
    const services = new Set<ExternalNoteTargets>();
    const serviceFor = (view: EditorView): ExternalNoteTargets => {
        const existing = serviceByView.get(view);
        if (existing) return existing;
        const service = new ExternalNoteTargets({
            app: plugin.app,
            applyLiveEdits: (edits) => applyFoldPreservingCommit(plugin.app, edits),
            sourceFile: () => view.state.field(editorInfoField, false)?.file ?? null,
            source: () => ({
                doc: view.state.doc,
                tabSize: view.state.facet(EditorState.tabSize),
                indentUnit: LIST_INDENT_UNIT,
            }),
            viewForFile: (file) => getCodeMirrorViewForFile(plugin.app, file),
            elementAtPoint: (point) => view.dom.ownerDocument.elementFromPoint(point.x, point.y),
            linkContext: (element, point) => {
                const markdownView = getMarkdownViewAtElement(plugin.app, element);
                const editor = view.dom.contains(element) ? view : markdownView && getCodeMirrorView(markdownView);
                const file = editor ? editor.state.field(editorInfoField, false)?.file : null;
                const position = editor && editor.dom.contains(element) ? editor.posAtCoords(point) : null;
                const line = editor && position !== null ? editor.state.doc.lineAt(position) : null;
                return {
                    file: file ?? markdownView?.file ?? null,
                    linkpath:
                        line && position !== null ? internalLinkpathAtOffset(line.text, position - line.from) : null,
                };
            },
            onPartialMove: () => {
                plugin.notifyPartialDrop();
            },
        });
        serviceByView.set(view, service);
        services.add(service);
        return service;
    };
    const options: MdDraggerCodeMirrorOptions = {
        // tabSize is always read live from EditorState.tabSize by the adapter.
        config: {
            tabSize: 4,
            listIndentUnit: LIST_INDENT_UNIT,
        },
        listIndentWidthPx: (view) => listIndentStepPx(view),
        contentLeft: (view) => view.dom.querySelector<HTMLElement>('.cm-line')!.getBoundingClientRect().left,
        handle: {
            render: (doc, block) => createObsidianHandle(doc, block),
            side: plugin.settings.handleGutterPosition === 'right' ? 'after' : 'before',
        },
        // Obsidian's Live Preview renders tables as HTML widgets; clicking a
        // cell opens a transient nested CM6 editor for that cell's text. The
        // dragger must stay dormant there (no handles, no drags, no gesture
        // interception): its document is just the cell text. The predicate is
        // evaluated per render/press because the nested editor is mounted
        // detached and only becomes identifiable once attached into the
        // table widget.
        enabled: isDraggerView,
        locate: (view) => ({
            sourceLineFromInput: (input) => {
                const target = elementTarget(input.native);
                if (target?.closest(`.${SELECTION_GRIP_CLASS}`)) return null;
                // Adapter already resolves handle → data-block-start.
                // Mobile text-row dragging is active only while drag mode is on.
                const fromHandle = handleSourceLineFromInput(view, input);
                if (!plugin.isMobilePlatform() || fromHandle !== null) return fromHandle;
                if (!plugin.isMobileDragModeEnabled() || !plugin.settings.enableMobileTextLongPressDrag) return null;
                if (target && !view.dom.contains(target)) return null;
                return lineAtPoint(view, input.point);
            },
        }),
        externalTarget: (view) => ({
            resolveDropPosition: (point, context) => serviceFor(view).resolve(point, context),
        }),
        commit: (view) => ({
            apply: (edits) => serviceFor(view).apply(edits),
        }),
        // Per view: the port reads this editor's document at scroll time, including
        // after Obsidian moves the editor into a card iframe or a pop-out window.
        ux: (view) => ({
            gesture: () => gestureConfig(plugin),
            selectionFromInput: (input, anchorBlock) => {
                const singleLineModifier = input.modifiers?.ctrlKey || input.modifiers?.metaKey;
                if (singleLineModifier && anchorBlock.type === BlockType.ListItem) {
                    const line = anchorBlock.lines.startLine;
                    return selectOne({
                        type: anchorBlock.type,
                        lines: { startLine: line, endLine: line },
                    });
                }
                return nativeBlockSelection(view.state, anchorBlock, view.state.facet(EditorState.tabSize));
            },
            modules: [
                autoScroll(
                    scrollPort(() => view.dom.ownerDocument),
                    () => ({
                        edgeZonePx: plugin.settings.autoScrollEdgeZonePx,
                        maxSpeedPx: plugin.settings.autoScrollMaxSpeedPx,
                    }),
                ),
            ],
        }),
        onChange: (result) => {
            for (const item of result.outputs) {
                if (
                    item.type === 'state_changed' &&
                    (item.state.type === 'ready_to_drag' || item.state.type === 'selecting')
                ) {
                    triggerHapticFeedback();
                }
                if (item.type === 'dropped') plugin.notifyDragDrop();
                if (item.type === 'dropped' || item.type === 'cancelled' || item.type === 'terminal') {
                    for (const service of services) service.clear();
                }
            }
        },
    };

    return [
        EditorView.editorAttributes.of({ class: ROOT_EDITOR_CLASS }),
        presentSettingsInEditorDocument(plugin),
        syncHandleGeometry(),
        ...mdDragger(options),
        dropIndicatorPaint(options),
        selectionPaint(),
        handleHover(),
        gestureShell(plugin),
        mobileDragSelectionReset(plugin),
        mobileSelectionGrips(plugin),
        externalTargetCleanup(serviceFor, services),
    ];
}

// Obsidian may move an editor into another document after building it (a
// canvas card's editor goes into the card's iframe), and no CodeMirror or
// Obsidian event reliably says so. The two plugins below re-check the editor's
// document on every update and before any pointer interaction can show a
// handle.

// The settings are presented in the document hosting the editor.
function presentSettingsInEditorDocument(host: ObsidianDraggerHost): Extension {
    return ViewPlugin.fromClass(
        class {
            private readonly present = () => host.settingsPresenter.presentIn(this.view.dom.ownerDocument);

            constructor(private readonly view: EditorView) {
                this.present();
                view.dom.addEventListener('pointerover', this.present, true);
                view.dom.addEventListener('pointerdown', this.present, true);
            }

            update() {
                this.present();
            }

            destroy() {
                this.view.dom.removeEventListener('pointerover', this.present, true);
                this.view.dom.removeEventListener('pointerdown', this.present, true);
            }
        },
    );
}

// Measure the host geometry that CSS cannot know: the distance from the
// handle gutter to the text edge, fold indicator spacing, and card clipping.
function syncHandleGeometry(): Extension {
    return ViewPlugin.fromClass(
        class {
            private readonly measure = () =>
                this.view.requestMeasure({
                    key: this,
                    read: (view) => {
                        const line = view.dom.querySelector<HTMLElement>('.cm-line')!.getBoundingClientRect();
                        const gutter = view.dom.querySelector<HTMLElement>('.md-dragger-gutter');
                        const rail = gutter?.getBoundingClientRect();
                        const rtl = view.textDirection === Direction.RTL;
                        const textOffset = rail
                            ? rtl
                                ? Math.min(0, line.right - rail.right)
                                : Math.max(0, line.left - rail.left)
                            : 0;

                        const collapseIndicator = view.dom.querySelector<HTMLElement>(
                            '.cm-fold-indicator .collapse-indicator',
                        );
                        const collapseIndicatorOffset = collapseIndicator
                            ? collapseIndicator.getBoundingClientRect().width
                            : 0;

                        const handleWidth = gutter
                            ?.querySelector<HTMLElement>('.md-dragger-handle')
                            ?.getBoundingClientRect().width;

                        const cardGutterLeft =
                            gutter && view.dom.ownerDocument.defaultView?.frameElement != null
                                ? gutter.getBoundingClientRect().left - view.scrollDOM.getBoundingClientRect().left
                                : null;
                        return {
                            textOffset,
                            handleWidth,
                            collapseIndicatorOffset,
                            cardGutterLeft,
                        };
                    },
                    write: ({ textOffset, handleWidth, collapseIndicatorOffset, cardGutterLeft }, view) => {
                        if (handleWidth && handleWidth > 0) {
                            view.dom.style.setProperty('--d-handle-width', `${handleWidth}px`);
                        } else {
                            view.dom.style.removeProperty('--d-handle-width');
                        }
                        view.dom.style.setProperty('--d-handle-text-offset', `${textOffset}px`);
                        view.dom.style.setProperty('--d-collapse-indicator-offset', `${collapseIndicatorOffset}px`);
                        if (cardGutterLeft === null) {
                            view.dom.removeAttribute(CARD_EDITOR_ATTR);
                            view.dom.style.removeProperty('--d-gutter-left');
                        } else {
                            view.dom.setAttribute(CARD_EDITOR_ATTR, '');
                            view.dom.style.setProperty('--d-gutter-left', `${cardGutterLeft}px`);
                        }
                    },
                });

            constructor(private readonly view: EditorView) {
                this.measure();
                view.dom.ownerDocument.defaultView?.requestAnimationFrame(() => this.measure());
                view.dom.addEventListener('pointerover', this.measure, true);
            }

            update() {
                this.measure();
            }

            destroy() {
                this.view.dom.removeEventListener('pointerover', this.measure, true);
            }
        },
    );
}

function externalTargetCleanup(
    serviceFor: (view: EditorView) => ExternalNoteTargets,
    services: Set<ExternalNoteTargets>,
): Extension {
    return ViewPlugin.fromClass(
        class {
            private readonly service: ExternalNoteTargets;

            constructor(view: EditorView) {
                this.service = serviceFor(view);
            }

            destroy() {
                this.service.destroy();
                services.delete(this.service);
            }
        },
    );
}

// Rendered pixel width of one list nesting level. Single source of truth:
// Obsidian's own rendering contract — --indent-unit × --indent-size (default
// 0.5625em × 4 = 2.25em) — read straight from the theme. No document scan,
// no fallback: the engine's geometry (level × step, anchor + step) always
// gets the same stable value, and theme changes apply automatically.
// --list-indent itself is a calc() chain (getComputedStyle returns it
// unparsed), so the two literals are read and multiplied instead.
function listIndentStepPx(view: EditorView): number {
    const win = view.dom.ownerDocument.defaultView;
    if (!win) throw new Error('Dragger: editor document has no window');
    const cs = win.getComputedStyle(view.contentDOM);
    const em = parseFloat(cs.getPropertyValue('--indent-unit')) * parseFloat(cs.getPropertyValue('--indent-size'));
    return em * parseFloat(cs.fontSize);
}

function createObsidianHandle(doc: Document, block: GutterBlock): HTMLElement {
    const handle = doc.win.createDiv();
    handle.className = HANDLE_CLASS;
    const capsule = doc.win.createDiv();
    capsule.className = 'd-handle-capsule';
    const badge = doc.win.createSpan();
    badge.className = 'd-handle-badge';
    badge.setAttribute('aria-hidden', 'true');
    setIcon(badge, blockIcon(block));
    capsule.appendChild(badge);
    const core = doc.win.createSpan();
    core.className = 'd-handle-core';
    core.setAttribute('aria-hidden', 'true');
    capsule.appendChild(core);
    handle.appendChild(capsule);
    return handle;
}

// True for real markdown editors only. Obsidian's nested table-cell editor
// lives inside the rendered `.cm-table-widget`; its whole DOM is transient,
// so the check is cheap and is re-evaluated on every render/press.
function isDraggerView(view: EditorView): boolean {
    return view.dom.closest('.cm-table-widget, .table-cell-wrapper') === null;
}

function triggerHapticFeedback(): void {
    const nav = navigator as Navigator & { vibrate?: (pattern: number | number[]) => boolean };
    if (typeof nav.vibrate !== 'function') return;
    try {
        nav.vibrate(10);
    } catch {
        // Some Android WebViews expose vibrate but reject it without permission.
    }
}

function gestureConfig(plugin: ObsidianDraggerHost) {
    const mobile = plugin.isMobilePlatform();
    const moveThreshold = mobile ? 8 : 4;
    const selectionMode: 'blocks' | 'range' = mobile ? 'blocks' : 'range';
    return {
        dragEnabled: !mobile || plugin.isMobileDragModeEnabled(),
        selectionMode,
        dragArmMs: mobile ? plugin.settings.mobileDragLongPressMs : 0,
        multiSelectMs: plugin.settings.mouseRangeSelectLongPressMs,
        dragStartMoveThresholdPx: moveThreshold,
        dragCancelMoveThresholdPx: moveThreshold,
        multiSelectEnabled: plugin.settings.enableMultiLineSelection !== false,
    };
}

// The drop seam is a plain CM6 line decoration built by the adapter
// (dropSeamDecoration) on the row the engine's seamRow gives — at the top of the
// first line or of a gap's first blank line, otherwise below the previous line,
// or, for a line cut from a paragraph or quote, wherever its drop zone puts it
// (across the middle of a gap's one blank line). The row itself is untouched —
// zero layout impact — and it
// rides the editor's render pipeline like the source highlight, so scrolling
// repaints it with the text flow. The visible line is drawn by an
// overflowing ::before/::after pseudo-element (styled by the protocol class
// names in styles.css); its x offset comes from CSS variables that the view
// plugin below fills from the adapter's seamOffset geometry.
function dropIndicatorPaint(options: CodeMirrorGeometryOptions): Extension {
    const dropIndicatorField = StateField.define<DecorationSet>({
        create: () => Decoration.none,
        update(deco, tr) {
            deco = deco.map(tr.changes);
            for (const effect of tr.effects) {
                if (effect.is(dragTransitionEffect)) {
                    deco = dropSeamDecoration(effect.value.outputs, tr.state);
                }
            }
            return deco;
        },
        provide: (field) =>
            EditorView.decorations.of((view) => {
                const decorations = view.state.field(field);
                const seam = decorations.iter();
                if (!seam.value) return decorations;
                // The engine targets the last hidden child. Paint on the rendered line
                // that owns it without changing the Markdown insertion boundary.
                const { from } = view.lineBlockAt(seam.from);
                return from === seam.from ? decorations : Decoration.set([seam.value.range(from)]);
            }),
    });

    return [
        dropIndicatorField,
        ViewPlugin.fromClass(
            class {
                private position: DropPosition | null = null;

                constructor(private readonly view: EditorView) {}

                update(update: ViewUpdate) {
                    let seamMoved = false;
                    for (const tr of update.transactions) {
                        for (const effect of tr.effects) {
                            if (effect.is(dragTransitionEffect)) {
                                this.position = dropSeamState(effect.value.outputs, update.state.doc).position;
                                seamMoved = true;
                            }
                        }
                    }
                    // Refill the geometry CSS variables on every drag_over —
                    // scrolling alone never changes geometry, so waiting for
                    // geometryChanged would leave the seam at a stale offset.
                    if (seamMoved || update.geometryChanged) this.sync();
                }

                private sync() {
                    if (this.position === null) {
                        this.removeSeamVars();
                        return;
                    }
                    const offset = seamOffset(this.view, this.position, options);
                    if (!offset) {
                        // No measurable seam (unrenderable target line): hide
                        // the indicator rather than leave the old position
                        // painted.
                        this.removeSeamVars();
                        return;
                    }
                    this.view.dom.style.setProperty('--d-seam-left', `${offset.left}px`);
                    this.view.dom.style.setProperty('--d-seam-width', `${offset.width}px`);
                }

                private removeSeamVars() {
                    this.view.dom.style.removeProperty('--d-seam-left');
                    this.view.dom.style.removeProperty('--d-seam-width');
                }
            },
        ),
    ];
}

// Selected source rows as CM6 line decorations built by the adapter
// (sourceHighlightDecoration) from the engine's per-view output stream
// (dragTransitionEffect) — no dispatch, no global bus, no cross-view leakage.
// Each row carries its nesting level as the protocol's --d-source-level; the
// rendered indent step is a view-level CSS variable set by the plugin below,
// and the stylesheet multiplies the two so the highlight leaves the nesting
// gap on the left.
const dragSourceLinesField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
        deco = deco.map(tr.changes);
        for (const effect of tr.effects) {
            if (effect.is(dragTransitionEffect)) {
                deco = sourceHighlightDecoration(effect.value.outputs, tr.state);
            }
        }
        return deco;
    },
    provide: (field) => EditorView.decorations.from(field),
});

function selectionPaint(): Extension {
    return [
        dragSourceLinesField,
        ViewPlugin.fromClass(
            class {
                private selectedRanges: LineRange[] = [];
                private indentStepSet = false;
                // Computed style is read in CodeMirror's measure phase, batched
                // with its own geometry reads; the write lands after all reads.
                private readonly indentStepMeasure = {
                    key: this,
                    read: (view: EditorView) => `${listIndentStepPx(view)}px`,
                    write: (step: string, view: EditorView) => view.dom.style.setProperty('--d-list-indent-step', step),
                };

                constructor(private readonly view: EditorView) {}

                update(update: ViewUpdate) {
                    for (const tr of update.transactions) {
                        for (const effect of tr.effects) {
                            if (effect.is(dragTransitionEffect)) {
                                const outputs = effect.value.outputs;
                                // Cross-pane broadcasts reach this view for the
                                // seam only — never sync handles to another
                                // view's drag selection.
                                const sourceDoc = dragSelectionDoc(outputs);
                                if (sourceDoc !== null && sourceDoc !== update.state.doc) continue;
                                const selection = selectionFromOutputs(outputs);
                                this.selectedRanges = selectionLineRanges(
                                    update.state.doc.lines,
                                    selection ?? { blocks: [] },
                                );
                            }
                        }
                    }
                    // The rendered indent step is a view-level CSS variable;
                    // the decoration only carries the nesting level.
                    if (!this.indentStepSet || update.geometryChanged) {
                        this.indentStepSet = true;
                        this.view.requestMeasure(this.indentStepMeasure);
                    }
                    this.syncSelectedHandles();
                }

                destroy() {
                    this.selectedRanges = [];
                    this.syncSelectedHandles();
                }

                private syncSelectedHandles() {
                    const handles = Array.from(this.view.dom.querySelectorAll(`.${HANDLE_CLASS}[data-block-start]`));
                    for (const handle of handles) {
                        const line = Number(handle.getAttribute('data-block-start'));
                        handle.classList.toggle(
                            'is-selected',
                            Number.isInteger(line) && isLineNumberInRanges(line, this.selectedRanges),
                        );
                    }
                }
            },
        ),
    ];
}

/**
 * Host display only: pointer over content → show that block's handle.
 * Uses adapter lineAtPoint + domain detectBlock + data-block-start.
 */
function handleHover(): Extension {
    return ViewPlugin.fromClass(
        class {
            private visible: HTMLElement | null = null;
            private readonly onMove = (e: PointerEvent) => {
                if (!isDraggerView(this.view)) {
                    this.setVisible(null);
                    return;
                }
                if (this.view.dom.ownerDocument.body.classList.contains(DRAGGING_BODY_CLASS)) {
                    this.setVisible(null);
                    return;
                }
                const line = lineAtPoint(this.view, { x: e.clientX, y: e.clientY });
                if (line === null) {
                    this.setVisible(null);
                    return;
                }
                const block = detectBlock(this.view.state.doc, line, {
                    tabSize: this.view.state.facet(EditorState.tabSize),
                });
                if (!block) {
                    this.setVisible(null);
                    return;
                }
                const handle = this.view.dom.querySelector(
                    `.${HANDLE_CLASS}[data-block-start="${block.lines.startLine}"]`,
                );
                this.setVisible(handle as HTMLElement | null);
            };
            private readonly onLeave = () => this.setVisible(null);

            constructor(private readonly view: EditorView) {
                this.view.dom.addEventListener('pointermove', this.onMove);
                this.view.dom.addEventListener('pointerleave', this.onLeave);
            }

            destroy() {
                this.view.dom.removeEventListener('pointermove', this.onMove);
                this.view.dom.removeEventListener('pointerleave', this.onLeave);
                this.setVisible(null);
            }

            private setVisible(handle: HTMLElement | null) {
                if (this.visible === handle) return;
                this.visible?.classList.remove('is-visible');
                this.visible = handle;
                handle?.classList.add('is-visible');
            }
        },
    );
}

type SelectionSegment = { startLine: number; endLine: number };

type MobileSelectionState = {
    selection: BlockSelection | null;
    selecting: boolean;
    decorations: DecorationSet;
};

function hasNonBlankLineBetween(doc: Doc, endLine: number, startLine: number): boolean {
    for (let line = endLine + 1; line < startLine; line++) {
        if (doc.line(line).text.trim().length > 0) return true;
    }
    return false;
}

function selectionSegmentsForGrips(doc: Doc, selection: BlockSelection): SelectionSegment[] {
    const blocks = [...selection.blocks].sort(
        (a, b) => a.lines.startLine - b.lines.startLine || a.lines.endLine - b.lines.endLine,
    );
    const segments: SelectionSegment[] = [];
    for (const block of blocks) {
        const last = segments[segments.length - 1];
        if (
            last &&
            (block.lines.startLine <= last.endLine || !hasNonBlankLineBetween(doc, last.endLine, block.lines.startLine))
        ) {
            last.endLine = Math.max(last.endLine, block.lines.endLine);
        } else {
            segments.push({ startLine: block.lines.startLine, endLine: block.lines.endLine });
        }
    }
    return segments;
}

function blockAtOrNearest(doc: Doc, line: number, tabSize: number): Block | null {
    const bounded = Math.max(1, Math.min(doc.lines, line));
    const direct = detectBlock(doc, bounded, { tabSize });
    if (direct) return direct;
    for (let offset = 1; offset < doc.lines; offset++) {
        if (bounded - offset >= 1) {
            const above = detectBlock(doc, bounded - offset, { tabSize });
            if (above) return above;
        }
        if (bounded + offset <= doc.lines) {
            const below = detectBlock(doc, bounded + offset, { tabSize });
            if (below) return below;
        }
    }
    return null;
}

function selectionAfterGripDrag(
    doc: Doc,
    selection: BlockSelection,
    edge: 'top' | 'bottom',
    segment: SelectionSegment,
    line: number,
    tabSize: number,
): BlockSelection | null {
    const target = blockAtOrNearest(doc, line, tabSize);
    if (!target) return null;
    const anchor = blockAtOrNearest(doc, edge === 'top' ? segment.endLine : segment.startLine, tabSize);
    if (!anchor) return null;
    let startLine: number;
    let endLine: number;
    if (edge === 'top') {
        const clamped = target.lines.startLine > anchor.lines.startLine ? anchor : target;
        startLine = Math.min(clamped.lines.startLine, anchor.lines.startLine);
        endLine = Math.max(clamped.lines.endLine, anchor.lines.endLine);
    } else {
        const clamped = target.lines.startLine < anchor.lines.startLine ? anchor : target;
        startLine = Math.min(anchor.lines.startLine, clamped.lines.startLine);
        endLine = Math.max(anchor.lines.endLine, clamped.lines.endLine);
    }
    const range = selectBlocksInLineRanges(doc, [{ startLine, endLine }], { tabSize });
    const others = selection.blocks.filter(
        (block) => block.lines.startLine < segment.startLine || block.lines.endLine > segment.endLine,
    );
    return selectBlocks([...others, ...range.blocks]);
}

function startSelectionGripDrag(
    view: EditorView,
    field: StateField<MobileSelectionState>,
    edge: 'top' | 'bottom',
    segment: SelectionSegment,
    event: PointerEvent,
): void {
    const win = view.dom.ownerDocument.defaultView;
    if (!win) return;
    const pointerId = event.pointerId;
    const tabSize = view.state.facet(EditorState.tabSize);
    const move = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        moveEvent.preventDefault();
        const line = lineAtPoint(view, { x: moveEvent.clientX, y: moveEvent.clientY });
        if (line === null) return;
        const current = view.state.field(field).selection;
        if (!current) return;
        const next = selectionAfterGripDrag(view.state.doc, current, edge, segment, line, tabSize);
        if (next) setDragSelection(view, next);
    };
    const end = (endEvent: PointerEvent) => {
        if (endEvent.pointerId !== pointerId) return;
        win.removeEventListener('pointermove', move, true);
        win.removeEventListener('pointerup', end, true);
        win.removeEventListener('pointercancel', end, true);
    };
    win.addEventListener('pointermove', move, { capture: true, passive: false });
    win.addEventListener('pointerup', end, true);
    win.addEventListener('pointercancel', end, true);
}

function mobileSelectionGrips(plugin: ObsidianDraggerHost): Extension {
    let field!: StateField<MobileSelectionState>;

    class SelectionGripWidget extends WidgetType {
        constructor(
            readonly edge: 'top' | 'bottom',
            readonly segment: SelectionSegment,
        ) {
            super();
        }

        eq(other: WidgetType): boolean {
            return (
                other instanceof SelectionGripWidget &&
                other.edge === this.edge &&
                other.segment.startLine === this.segment.startLine &&
                other.segment.endLine === this.segment.endLine
            );
        }

        ignoreEvent(): boolean {
            return false;
        }

        toDOM(view: EditorView): HTMLElement {
            const el = view.dom.ownerDocument.win.createDiv();
            el.className = `${SELECTION_GRIP_CLASS} ${SELECTION_GRIP_CLASS}-${this.edge}`;
            el.setAttribute('aria-label', this.edge === 'top' ? 'Adjust selection start' : 'Adjust selection end');
            el.addEventListener('pointerdown', (event) => {
                if (event.pointerType === 'mouse' && event.button !== 0) return;
                event.preventDefault();
                event.stopPropagation();
                startSelectionGripDrag(view, field, this.edge, this.segment, event);
            });
            return el;
        }
    }

    const buildDecorations = (
        state: EditorState,
        selection: BlockSelection | null,
        selecting: boolean,
    ): DecorationSet => {
        if (!selecting || !selection || !plugin.isMobilePlatform() || !plugin.isMobileDragModeEnabled()) {
            return Decoration.none;
        }
        const decorations: Range<Decoration>[] = [];
        for (const segment of selectionSegmentsForGrips(state.doc, selection)) {
            if (segment.startLine < 1 || segment.endLine > state.doc.lines) continue;
            decorations.push(
                Decoration.widget({ widget: new SelectionGripWidget('top', segment), side: -1 }).range(
                    state.doc.line(segment.startLine).from,
                ),
            );
            decorations.push(
                Decoration.widget({ widget: new SelectionGripWidget('bottom', segment), side: 1 }).range(
                    state.doc.line(segment.endLine).from,
                ),
            );
        }
        return Decoration.set(decorations);
    };

    field = StateField.define<MobileSelectionState>({
        create: () => ({ selection: null, selecting: false, decorations: Decoration.none }),
        update(previous, tr) {
            let selecting = previous.selecting;
            let selection = previous.selection;
            for (const effect of tr.effects) {
                if (!effect.is(dragTransitionEffect)) continue;
                for (const output of effect.value.outputs) {
                    if (output.type === 'state_changed') {
                        selecting = output.state.type === 'selecting';
                        if (!selecting) selection = null;
                    } else if (output.type === 'selection_changed') {
                        selection = selecting ? output.selection : null;
                    } else if (output.type === 'cancelled' || output.type === 'terminal' || output.type === 'dropped') {
                        selecting = false;
                        selection = null;
                    }
                }
            }
            return {
                selection,
                selecting,
                decorations: buildDecorations(tr.state, selection, selecting),
            };
        },
        provide: (f) => EditorView.decorations.from(f, (value) => value.decorations),
    });
    return field;
}

function mobileDragSelectionReset(plugin: ObsidianDraggerHost): Extension {
    return ViewPlugin.fromClass(
        class {
            private readonly unsubscribe: () => void;

            constructor(private readonly view: EditorView) {
                this.unsubscribe = plugin.onMobileDragModeChange((enabled) => {
                    if (!enabled) clearDragInteraction(this.view);
                });
            }

            destroy() {
                this.unsubscribe();
            }
        },
    );
}

// Drag-state classes and the touch-move lock go on the document that contains
// the editor: the main window's, a pop-out window's, or a canvas card's iframe.
function gestureShell(plugin: ObsidianDraggerHost): Extension {
    return ViewPlugin.fromClass(
        class {
            private lastPress: { event: PointerEvent; onHandle: boolean; onText: boolean } | null = null;
            private lockedDocument: Document | null = null;
            private selecting = false;
            private readonly onPointerDown = (e: PointerEvent) => {
                // Nested table-cell editors are not dragger views: never
                // record a press or (mobile) block their pointer handling.
                if (!isDraggerView(this.view)) return;
                const target = elementTarget(e);
                if (target?.closest(`.${SELECTION_GRIP_CLASS}`)) return;
                const onHandle = target?.closest(`.${HANDLE_CLASS}`) != null;
                // Only a short press that started on a handle may open the
                // block menu — cancels from Escape or presses on non-handle
                // space must not.
                this.lastPress = {
                    event: e,
                    onHandle,
                    onText:
                        plugin.isMobilePlatform() &&
                        plugin.isMobileDragModeEnabled() &&
                        plugin.settings.enableMobileTextLongPressDrag &&
                        !!target &&
                        this.view.dom.contains(target),
                };
                // A handle press belongs to Dragger. Obsidian's compatibility mousedown
                // otherwise resets the selection after mouseup and drops indent marks
                // for the newly folded descendants.
                const handlePress = this.lastPress.onHandle && e.button === 0 && e.pointerType === 'mouse';
                if (handlePress) {
                    e.preventDefault();
                    this.view.focus();
                } else if (plugin.isMobilePlatform() && plugin.isMobileDragModeEnabled() && !this.selecting) {
                    e.preventDefault();
                }
            };
            private readonly onTouchMove = (e: TouchEvent) => {
                e.preventDefault();
            };
            private readonly onFocusIn = (e: FocusEvent) => {
                if (!isDraggerView(this.view)) return;
                if (!plugin.isMobilePlatform() || !plugin.isMobileDragModeEnabled()) return;
                const target = e.target as HTMLElement | null;
                if (target && typeof target.closest === 'function' && target.closest('.cm-content')) target.blur();
            };
            private readonly onContextMenu = (e: Event) => {
                if (!isDraggerView(this.view)) return;
                if (!plugin.isMobilePlatform()) return;
                if (!plugin.isMobileDragModeEnabled() && !this.lastPress?.onHandle && !this.lastPress?.onText) {
                    return;
                }
                e.preventDefault();
            };

            constructor(private readonly view: EditorView) {
                this.view.dom.addEventListener('pointerdown', this.onPointerDown, true);
                this.view.dom.addEventListener('contextmenu', this.onContextMenu, true);
                this.view.dom.addEventListener('focusin', this.onFocusIn, true);
            }

            update(update: ViewUpdate) {
                for (const tr of update.transactions) {
                    for (const effect of tr.effects) {
                        if (effect.is(dragTransitionEffect)) this.consume(effect.value.outputs);
                    }
                }
            }

            destroy() {
                this.setLock(false);
                // The consuming plugin may be destroyed before the runtime flushes its
                // final state; always clear the dragging class so the cursor
                // never stays stuck in grab mode.
                this.view.dom.ownerDocument.body.classList.remove(DRAGGING_BODY_CLASS);
                this.view.dom.ownerDocument.body.classList.remove(DRAGGING_COPY_BODY_CLASS);
                this.view.dom.removeEventListener('pointerdown', this.onPointerDown, true);
                this.view.dom.removeEventListener('contextmenu', this.onContextMenu, true);
                this.view.dom.removeEventListener('focusin', this.onFocusIn, true);
            }

            consume(outputs: PipelineResult['outputs']) {
                for (const output of outputs) {
                    if (output.type === 'state_changed') {
                        const t = output.state.type;
                        this.selecting = t === 'selecting';
                        this.setLock(t === 'ready_to_drag' || t === 'dragging');
                        this.view.dom.ownerDocument.body.classList.toggle(DRAGGING_BODY_CLASS, t === 'dragging');
                        if (t !== 'dragging') {
                            this.view.dom.ownerDocument.body.classList.remove(DRAGGING_COPY_BODY_CLASS);
                        }
                    }
                    if (output.type === 'drag_over') {
                        this.view.dom.ownerDocument.body.classList.toggle(
                            DRAGGING_COPY_BODY_CLASS,
                            output.drop.mode === 'copy',
                        );
                    }
                    if (output.type === 'cancelled' && output.reason === 'press_cancelled') {
                        const press = this.lastPress;
                        this.lastPress = null;
                        const startLine = output.selection?.blocks[0]?.lines.startLine;
                        if (press && press.onHandle && typeof startLine === 'number') {
                            const { clientX, clientY } = press.event;
                            window.requestAnimationFrame(() => {
                                plugin.openBlockMenu(this.view, { clientX, clientY } as PointerEvent, startLine);
                            });
                        }
                    }
                    if (output.type === 'dropped' || output.type === 'terminal' || output.type === 'cancelled') {
                        this.lastPress = null;
                        this.view.dom.ownerDocument.body.classList.remove(DRAGGING_COPY_BODY_CLASS);
                    }
                }
            }

            private setLock(locked: boolean) {
                if (locked === (this.lockedDocument !== null)) return;
                if (locked) {
                    const doc = this.view.dom.ownerDocument;
                    doc.body.classList.add(MOBILE_GESTURE_LOCK_CLASS);
                    doc.addEventListener('touchmove', this.onTouchMove, { capture: true, passive: false });
                    this.lockedDocument = doc;
                } else if (this.lockedDocument !== null) {
                    this.lockedDocument.body.classList.remove(MOBILE_GESTURE_LOCK_CLASS);
                    this.lockedDocument.removeEventListener('touchmove', this.onTouchMove, true);
                    this.lockedDocument = null;
                }
            }
        },
    );
}
