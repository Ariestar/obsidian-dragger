// @vitest-environment jsdom
import { EditorState, StateEffect } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { dragHandleExtension, type ObsidianDraggerHost } from './obsidian-dragger';
import { DEFAULT_SETTINGS } from '../../plugin/settings-types';

function mockPlugin(): ObsidianDraggerHost {
    return {
        app: {
            workspace: { getLeavesOfType: () => [] },
            metadataCache: { getFirstLinkpathDest: () => null },
            vault: { getAbstractFileByPath: () => null },
        } as unknown as App,
        settings: {
            ...DEFAULT_SETTINGS,
            enableMultiLineSelection: true,
            mouseRangeSelectLongPressMs: 700,
            mobileDragLongPressMs: 200,
            autoScrollEdgeZonePx: 40,
            autoScrollMaxSpeedPx: 12,
            handleGutterPosition: 'left',
        },
        isMobilePlatform: () => false,
        isMobileDragModeEnabled: () => false,
        onMobileDragModeChange: () => () => {},
        notifyDragDrop: () => {},
        notifyPartialDrop: () => {},
        openBlockMenu: () => {},
        settingsPresenter: { presentIn: () => {} },
    };
}

function makeViewWith(plugin: ObsidianDraggerHost, doc: string): EditorView {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    return new EditorView({
        state: EditorState.create({ doc, extensions: dragHandleExtension(plugin) }),
        parent,
    });
}

function makeView(doc: string, settingsOverrides?: Partial<ObsidianDraggerHost['settings']>): EditorView {
    const plugin = mockPlugin();
    if (settingsOverrides) plugin.settings = { ...plugin.settings, ...settingsOverrides };
    return makeViewWith(plugin, doc);
}

function makeMobileView(
    doc: string,
    settingsOverrides?: Partial<ObsidianDraggerHost['settings']>,
    dragMode = false,
): EditorView {
    const plugin = mockPlugin();
    if (settingsOverrides) plugin.settings = { ...plugin.settings, ...settingsOverrides };
    plugin.isMobilePlatform = () => true;
    plugin.isMobileDragModeEnabled = () => dragMode;
    return makeViewWith(plugin, doc);
}

function pointer(
    type: string,
    x: number,
    y: number,
    modifiers?: { ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean },
    pointerType = 'mouse',
): PointerEvent {
    const event = new PointerEvent(type, {
        pointerId: 1,
        pointerType,
        cancelable: true,
        clientX: x,
        clientY: y,
        buttons: type === 'pointerup' ? 0 : 1,
        bubbles: true,
        ctrlKey: modifiers?.ctrlKey,
        altKey: modifiers?.altKey,
        metaKey: modifiers?.metaKey,
    });
    Object.defineProperty(event, 'view', { value: window });
    return event;
}

const nextFrame = () => new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));

/** Mirrors Obsidian's Live Preview table DOM: the rendered table is a block
 * widget (`cm-table-widget`); a focused cell hosts the nested cell editor
 * in a `table-cell-wrapper` inside it. */
function tableCellEditorParent(): HTMLElement {
    const widget = document.createElement('div');
    widget.className = 'cm-embed-block cm-table-widget markdown-rendered';
    const wrapper = document.createElement('div');
    wrapper.className = 'table-cell-wrapper';
    widget.appendChild(wrapper);
    document.body.appendChild(widget);
    return wrapper;
}

describe('platform/codemirror nested table-cell editor', () => {
    it('suppresses handles in a table cell wrapper without the outer widget class', async () => {
        const wrapper = document.createElement('div');
        wrapper.className = 'table-cell-wrapper';
        document.body.appendChild(wrapper);
        const view = new EditorView({
            state: EditorState.create({ doc: 'cell text', extensions: dragHandleExtension(mockPlugin()) }),
            parent: wrapper,
        });
        await nextFrame();
        expect(view.dom.querySelector('.md-dragger-handle')).toBeNull();
        view.destroy();
        wrapper.remove();
    });

    it('ignores presses on a painted handle after attachment to a table-cell wrapper alone', async () => {
        const wrapper = document.createElement('div');
        const view = new EditorView({
            state: EditorState.create({ doc: 'cell text', extensions: dragHandleExtension(mockPlugin()) }),
            parent: wrapper,
        });
        try {
            // The editor was created before its wrapper identifies it as a cell.
            const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle');
            if (!handle) throw new Error('Expected a painted handle before attachment');

            wrapper.className = 'table-cell-wrapper';
            document.body.appendChild(wrapper);
            expect(view.dom.closest('.cm-table-widget')).toBeNull();
            expect(view.dom.contains(handle)).toBe(true);

            // Press immediately, before a render can remove the stale handle.
            handle.dispatchEvent(pointer('pointerdown', 0, 0));
            window.dispatchEvent(pointer('pointermove', 0, 0));
            window.dispatchEvent(pointer('pointermove', 12, 12));
            await nextFrame();
            expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source')).toHaveLength(0);
        } finally {
            window.dispatchEvent(pointer('pointerup', 12, 12));
            view.destroy();
            wrapper.remove();
        }
    });

    it('renders no handle and never starts a drag when constructed inside the table widget', async () => {
        const view = new EditorView({
            state: EditorState.create({ doc: 'cell text', extensions: dragHandleExtension(mockPlugin()) }),
            parent: tableCellEditorParent(),
        });
        await nextFrame();

        // The cell editor's document is just the cell text (a paragraph
        // block) — without the enabled guard it would paint a handle.
        expect(view.dom.querySelector('.md-dragger-handle')).toBeNull();
        // The gutter rail itself is suppressed by the host stylesheet via the
        // .d-root-editor scope — the extension must be fully applied here.
        expect(view.dom.classList.contains('d-root-editor')).toBe(true);

        const content = view.dom.querySelector<HTMLElement>('.cm-content');
        expect(content).not.toBeNull();
        content?.dispatchEvent(pointer('pointerdown', 0, 0));
        window.dispatchEvent(pointer('pointermove', 0, 0));
        window.dispatchEvent(pointer('pointermove', 12, 12));
        await nextFrame();
        expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBe(0);
        view.destroy();
    });

    it('does not blur content focused inside a nested table-cell editor in drag mode', async () => {
        const plugin = mockPlugin();
        plugin.isMobilePlatform = () => true;
        plugin.isMobileDragModeEnabled = () => true;
        const parent = tableCellEditorParent();
        const view = new EditorView({
            state: EditorState.create({ doc: 'cell text', extensions: dragHandleExtension(plugin) }),
            parent,
        });
        try {
            await nextFrame();
            const content = view.dom.querySelector<HTMLElement>('.cm-content')!;
            const blur = vi.spyOn(content, 'blur');
            content.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
            expect(blur).not.toHaveBeenCalled();
        } finally {
            view.destroy();
            parent.closest('.cm-table-widget')?.remove();
        }
    });

    it('ignores presses after a detached mount is attached into the table widget', async () => {
        // Obsidian constructs the cell editor detached and only then appends
        // it into the table widget, so the enabled predicate is false only
        // from the first attach onward; the per-press re-check must stop a
        // drag that would otherwise start from the painted handle.
        const wrapper = document.createElement('div');
        const view = new EditorView({
            state: EditorState.create({ doc: 'cell text', extensions: dragHandleExtension(mockPlugin()) }),
            parent: wrapper,
        });
        const widget = document.createElement('div');
        widget.className = 'cm-embed-block cm-table-widget markdown-rendered';
        wrapper.className = 'table-cell-wrapper';
        widget.appendChild(wrapper);
        document.body.appendChild(widget);
        await nextFrame();

        const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle');
        if (handle) {
            handle.dispatchEvent(pointer('pointerdown', 0, 0));
            window.dispatchEvent(pointer('pointermove', 12, 12));
            await nextFrame();
        }
        expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBe(0);
        view.destroy();
        widget.remove();
    });
});

describe('mobile gesture shell', () => {
    const settle = (ms = 0) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

    it('keeps scrolling unlocked while a mobile press arms, and cancels when it moves', async () => {
        const view = makeMobileView('- item one\n- item two', { mobileDragLongPressMs: 10 }, true);
        await nextFrame();
        try {
            const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle')!;
            handle.dispatchEvent(pointer('pointerdown', 0, 0, undefined, 'touch'));
            expect(document.body.classList.contains('d-mobile-gesture-lock')).toBe(false);

            window.dispatchEvent(pointer('pointermove', 20, 20, undefined, 'touch'));
            await settle(30);
            expect(document.body.classList.contains('d-mobile-gesture-lock')).toBe(false);
            expect(document.body.classList.contains('d-dragging')).toBe(false);
        } finally {
            view.destroy();
        }
    });

    it('does not open the block menu when a handle press moves before the arm', async () => {
        const plugin = mockPlugin();
        plugin.settings = { ...plugin.settings, mobileDragLongPressMs: 20 };
        plugin.isMobilePlatform = () => true;
        plugin.isMobileDragModeEnabled = () => true;
        const openBlockMenu = vi.fn();
        plugin.openBlockMenu = openBlockMenu;
        const view = makeViewWith(plugin, '- item one\n- item two');
        await nextFrame();
        try {
            const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle')!;
            handle.dispatchEvent(pointer('pointerdown', 0, 0, undefined, 'touch'));
            window.dispatchEvent(pointer('pointermove', 20, 20, undefined, 'touch'));
            await settle(40);
            expect(openBlockMenu).not.toHaveBeenCalled();
        } finally {
            view.destroy();
        }
    });

    it('locks scrolling once the long press arms, and releases it on pointerup', async () => {
        const view = makeMobileView('- item one\n- item two', { mobileDragLongPressMs: 10 }, true);
        await nextFrame();
        try {
            const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle')!;
            handle.dispatchEvent(pointer('pointerdown', 0, 0, undefined, 'touch'));
            await settle(30);
            expect(document.body.classList.contains('d-mobile-gesture-lock')).toBe(true);
            expect(document.body.classList.contains('d-dragging')).toBe(false);

            window.dispatchEvent(pointer('pointerup', 0, 0, undefined, 'touch'));
            expect(document.body.classList.contains('d-mobile-gesture-lock')).toBe(false);
        } finally {
            view.destroy();
        }
    });

    it('disables touching input and drag while mobile drag mode is off, but keeps the handle menu', async () => {
        const plugin = mockPlugin();
        plugin.settings = { ...plugin.settings, mobileDragLongPressMs: 10 };
        plugin.isMobilePlatform = () => true;
        const openBlockMenu = vi.fn();
        plugin.openBlockMenu = openBlockMenu;
        const view = makeViewWith(plugin, '- item one\n- item two');
        await nextFrame();
        try {
            const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle')!;
            const press = pointer('pointerdown', 0, 0, undefined, 'touch');
            handle.dispatchEvent(press);
            expect(press.defaultPrevented).toBe(false);
            await settle(30);
            expect(document.body.classList.contains('d-mobile-gesture-lock')).toBe(false);
            expect(document.body.classList.contains('d-dragging')).toBe(false);

            window.dispatchEvent(pointer('pointerup', 0, 0, undefined, 'touch'));
            await nextFrame();
            expect(openBlockMenu).toHaveBeenCalledTimes(1);
        } finally {
            view.destroy();
        }
    });

    it('prevents native input focus and vibrates when drag becomes ready, not on move', async () => {
        const vibrate = vi.fn(() => true);
        const original = Object.getOwnPropertyDescriptor(navigator, 'vibrate');
        Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });
        const view = makeMobileView('- item one\n- item two', { mobileDragLongPressMs: 10 }, true);
        await nextFrame();
        try {
            const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle')!;
            const press = pointer('pointerdown', 0, 0, undefined, 'touch');
            handle.dispatchEvent(press);
            expect(press.defaultPrevented).toBe(true);
            await settle(30);
            expect(vibrate).toHaveBeenCalledTimes(1);
            expect(vibrate).toHaveBeenCalledWith(10);

            window.dispatchEvent(pointer('pointermove', 20, 20, undefined, 'touch'));
            expect(vibrate).toHaveBeenCalledTimes(1);
        } finally {
            view.destroy();
            if (original) Object.defineProperty(navigator, 'vibrate', original);
            else Reflect.deleteProperty(navigator, 'vibrate');
        }
    });

    it('vibrates again when multi-select activates', async () => {
        const vibrate = vi.fn(() => true);
        const original = Object.getOwnPropertyDescriptor(navigator, 'vibrate');
        Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });
        const view = makeMobileView(
            '- item one\n- item two',
            { mobileDragLongPressMs: 10, mouseRangeSelectLongPressMs: 30 },
            true,
        );
        await nextFrame();
        try {
            const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle')!;
            handle.dispatchEvent(pointer('pointerdown', 0, 0, undefined, 'touch'));
            await settle(60);
            expect(vibrate).toHaveBeenCalledTimes(2);
            window.dispatchEvent(pointer('pointerup', 0, 0, undefined, 'touch'));
        } finally {
            view.destroy();
            if (original) Object.defineProperty(navigator, 'vibrate', original);
            else Reflect.deleteProperty(navigator, 'vibrate');
        }
    });

    it('clears multi-select when mobile drag mode is turned off', async () => {
        const listeners = new Set<(enabled: boolean) => void>();
        const plugin = mockPlugin();
        plugin.settings = { ...plugin.settings, mobileDragLongPressMs: 10, mouseRangeSelectLongPressMs: 20 };
        plugin.isMobilePlatform = () => true;
        let dragMode = true;
        plugin.isMobileDragModeEnabled = () => dragMode;
        plugin.onMobileDragModeChange = (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        };
        const view = makeViewWith(plugin, '- item one\n- item two');
        await nextFrame();
        try {
            const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle')!;
            handle.dispatchEvent(pointer('pointerdown', 0, 0, undefined, 'touch'));
            await settle(60);
            expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBeGreaterThan(0);

            dragMode = false;
            for (const listener of listeners) listener(false);
            expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBe(0);
            window.dispatchEvent(pointer('pointerup', 0, 0, undefined, 'touch'));
        } finally {
            view.destroy();
        }
    });

    it('cancels a pending hold when drag mode is turned off', async () => {
        const listeners = new Set<(enabled: boolean) => void>();
        const plugin = mockPlugin();
        plugin.settings = { ...plugin.settings, mobileDragLongPressMs: 20, mouseRangeSelectLongPressMs: 30 };
        plugin.isMobilePlatform = () => true;
        let dragMode = true;
        plugin.isMobileDragModeEnabled = () => dragMode;
        plugin.onMobileDragModeChange = (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        };
        const view = makeViewWith(plugin, '- item one\n- item two');
        await nextFrame();
        try {
            const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle')!;
            handle.dispatchEvent(pointer('pointerdown', 0, 0, undefined, 'touch'));
            dragMode = false;
            for (const listener of listeners) listener(false);

            await settle(80);
            expect(document.body.classList.contains('d-mobile-gesture-lock')).toBe(false);
            expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBe(0);
            window.dispatchEvent(pointer('pointerup', 0, 0, undefined, 'touch'));
        } finally {
            view.destroy();
        }
    });

    it('arms text long-press drag from a mobile row in drag mode when the setting is enabled', async () => {
        const view = makeMobileView('- item one\n- item two', { mobileDragLongPressMs: 10 }, true);
        await nextFrame();
        try {
            vi.spyOn(view, 'posAtCoords').mockReturnValue(0);
            vi.spyOn(view.contentDOM, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 100));
            const line = view.dom.querySelector<HTMLElement>('.cm-line')!;
            line.dispatchEvent(pointer('pointerdown', 20, 20, undefined, 'touch'));
            await settle(30);
            expect(document.body.classList.contains('d-mobile-gesture-lock')).toBe(true);

            window.dispatchEvent(pointer('pointerup', 20, 20, undefined, 'touch'));
        } finally {
            view.destroy();
        }
    });

    it('does not arm a row press when mobile text long-press drag is disabled', async () => {
        const view = makeMobileView(
            '- item one\n- item two',
            { mobileDragLongPressMs: 10, enableMobileTextLongPressDrag: false },
            true,
        );
        await nextFrame();
        try {
            vi.spyOn(view, 'posAtCoords').mockReturnValue(0);
            vi.spyOn(view.contentDOM, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 100));
            const line = view.dom.querySelector<HTMLElement>('.cm-line')!;
            line.dispatchEvent(pointer('pointerdown', 20, 20, undefined, 'touch'));
            await settle(30);
            expect(document.body.classList.contains('d-mobile-gesture-lock')).toBe(false);
            window.dispatchEvent(pointer('pointerup', 20, 20, undefined, 'touch'));
        } finally {
            view.destroy();
        }
    });

    it('suppresses the native context menu for a mobile handle press', async () => {
        const view = makeMobileView('- item one\n- item two');
        await nextFrame();
        try {
            const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle')!;
            handle.dispatchEvent(pointer('pointerdown', 0, 0, undefined, 'touch'));
            const menu = new Event('contextmenu', { bubbles: true, cancelable: true });
            handle.dispatchEvent(menu);
            expect(menu.defaultPrevented).toBe(true);
        } finally {
            view.destroy();
        }
    });

    it('shows range grips for selected blocks and adjusts and adds isolated segments', async () => {
        const view = makeMobileView(
            'one\n\ntwo\n\nthree\n\nfour',
            { mobileDragLongPressMs: 10, mouseRangeSelectLongPressMs: 20 },
            true,
        );
        await nextFrame();
        try {
            vi.spyOn(view, 'posAtCoords').mockImplementation((coords) => {
                const line = Math.max(1, Math.min(7, Math.round(coords.y / 10) || 1));
                return view.state.doc.line(line).from;
            });
            vi.spyOn(view.contentDOM, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 100));

            const blockHandle = (line: number) =>
                view.dom.querySelector<HTMLElement>(`.md-dragger-handle[data-block-start="${line}"]`)!;
            blockHandle(3).dispatchEvent(pointer('pointerdown', 0, 0, undefined, 'touch'));
            await settle(60);
            expect(document.body.classList.contains('d-mobile-gesture-lock')).toBe(false);
            expect(view.dom.querySelectorAll('.d-selection-grip').length).toBe(2);

            const topGrip = view.dom.querySelector<HTMLElement>('.d-selection-grip-top')!;
            topGrip.dispatchEvent(pointer('pointerdown', 0, 0, undefined, 'touch'));
            window.dispatchEvent(pointer('pointermove', 0, 10, undefined, 'touch'));
            window.dispatchEvent(pointer('pointerup', 0, 10, undefined, 'touch'));
            await nextFrame();
            expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBe(2);

            blockHandle(7).dispatchEvent(pointer('pointerdown', 0, 0, undefined, 'touch'));
            await settle(40);
            window.dispatchEvent(pointer('pointerup', 0, 0, undefined, 'touch'));
            expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBe(3);
            expect(view.dom.querySelectorAll('.d-selection-grip').length).toBe(4);
        } finally {
            view.destroy();
        }
    });
});

describe('platform/codemirror drag paint', () => {
    it('highlights the source rows while dragging a plain document', async () => {
        const view = makeView('plain paragraph\nanother line');
        await nextFrame();

        const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle');
        expect(handle).not.toBeNull();
        if (!handle) return;

        // Press the handle and move past the drag-arm threshold: this drives
        // the drag_source_changed → selectionPaint → line-decoration path
        // whose list-indent measurement used to throw on plain documents.
        handle.dispatchEvent(pointer('pointerdown', 0, 0));
        window.dispatchEvent(pointer('pointermove', 0, 0));
        window.dispatchEvent(pointer('pointermove', 12, 12));
        await nextFrame();

        // The source rows carry the highlight as CM6 line decorations.
        expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBeGreaterThan(0);
        view.destroy();
    });

    it('highlights the source rows while dragging a single-level list document', async () => {
        const view = makeView('- item one\n- item two');
        await nextFrame();

        const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle');
        expect(handle).not.toBeNull();
        if (!handle) return;

        handle.dispatchEvent(pointer('pointerdown', 0, 0));
        window.dispatchEvent(pointer('pointermove', 0, 0));
        window.dispatchEvent(pointer('pointermove', 12, 12));
        await nextFrame();

        expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBeGreaterThan(0);
        view.destroy();
    });

    it('only highlights the single line list item when ctrl/cmd is held on drag start', async () => {
        const view = makeView('- parent\n    - child');
        await nextFrame();

        const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle');
        expect(handle).not.toBeNull();
        if (!handle) return;

        handle.dispatchEvent(pointer('pointerdown', 0, 0, { ctrlKey: true }));
        window.dispatchEvent(pointer('pointermove', 0, 0, { ctrlKey: true }));
        window.dispatchEvent(pointer('pointermove', 12, 12, { ctrlKey: true }));
        await nextFrame();

        expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBe(1);
        view.destroy();
    });

    it('focuses the pressed editor even when a handle gesture makes no edit', async () => {
        const previous = makeView('other');
        const view = makeView('- item');
        try {
            await nextFrame();
            previous.focus();
            expect(previous.hasFocus).toBe(true);
            view.dom.querySelector<HTMLElement>('.md-dragger-handle')!.dispatchEvent(pointer('pointerdown', 0, 0));
            window.dispatchEvent(pointer('pointercancel', 0, 0));
            expect(view.hasFocus).toBe(true);
            expect(view.state.doc.toString()).toBe('- item');
        } finally {
            view.destroy();
            previous.destroy();
        }
    });

    it('keeps the hidden checklist child nested when moving its parent under another item', async () => {
        const view = makeView('- [ ] move\n\t- [ ] child\n- [ ] target');
        const { doc } = view.state;
        vi.spyOn(view.dom, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 100));
        view.dispatch({
            effects: StateEffect.appendConfig.of(
                EditorView.decorations.of(
                    Decoration.set([Decoration.replace({}).range(doc.line(1).to, doc.line(2).to)]),
                ),
            ),
        });
        await nextFrame();
        try {
            const press = pointer('pointerdown', 0, 0);
            view.dom.querySelector<HTMLElement>('.md-dragger-handle')!.dispatchEvent(press);
            expect(press.defaultPrevented).toBe(true);
            window.dispatchEvent(pointer('pointermove', 36, 30));
            window.dispatchEvent(pointer('pointerup', 36, 30));
            await nextFrame();
            expect(view.state.doc.toString()).toBe('- [ ] target\n    - [ ] move\n        - [ ] child');
        } finally {
            view.destroy();
        }
    });

    it('paints the seam below the visible parent when its last child is folded', async () => {
        const view = makeView('- move\n- [ ] parent\n    - child');
        const { doc } = view.state;
        vi.spyOn(view.dom, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 100));
        view.dispatch({
            effects: StateEffect.appendConfig.of(
                EditorView.decorations.of(Decoration.set([Decoration.replace({}).range(doc.line(2).to, doc.length)])),
            ),
        });
        await nextFrame();
        try {
            view.dom.querySelector<HTMLElement>('.md-dragger-handle')!.dispatchEvent(pointer('pointerdown', 0, 0));
            window.dispatchEvent(pointer('pointermove', 40, 40));
            window.dispatchEvent(pointer('pointermove', 0, 30));
            await nextFrame();
            expect(view.dom.querySelector('.cm-line.md-dragger-drop-seam-below')?.textContent).toContain('parent');
        } finally {
            view.destroy();
        }
    });

    it('paints a rejected in-place seam as a grey indicator widget', async () => {
        // List rows resolve a drop position in jsdom without DOM measurement
        // (the list branch of lineBand uses the indent step, not coordsAtPos),
        // so hovering back over the source row yields a real in-place seam.
        const view = makeView('- item one\n- item two');
        await nextFrame();

        const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle');
        expect(handle).not.toBeNull();
        if (!handle) return;

        handle.dispatchEvent(pointer('pointerdown', 0, 0));
        // Move far enough to start dragging, then hover back over the source
        // handle position (a rejected in-place seam).
        window.dispatchEvent(pointer('pointermove', 40, 40));
        window.dispatchEvent(pointer('pointermove', 0, 0));
        await nextFrame();

        // The seam row carries the line decoration, marked grey (invalid).
        const row = view.dom.querySelector<HTMLElement>('.cm-line.md-dragger-drop-seam');
        expect(row).not.toBeNull();
        expect(row?.classList.contains('is-invalid')).toBe(true);
        // The x-offset CSS variables are refilled on every drag_over, not
        // only on geometry changes.
        expect(view.dom.style.getPropertyValue('--d-seam-left')).not.toBe('');
        view.destroy();
    });

    it('clears the source highlight when pressing non-block space after a long-press multi-select', async () => {
        // Short long-press so the range sweep (selecting) arms quickly.
        const view = makeView('- item one\n- item two\n- item three', { mouseRangeSelectLongPressMs: 10 });
        await nextFrame();

        const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle');
        expect(handle).not.toBeNull();
        if (!handle) return;

        // Long-press the handle → range sweep enters 'selecting' → the
        // selection highlight is painted.
        handle.dispatchEvent(pointer('pointerdown', 0, 0));
        await new Promise((resolve) => window.setTimeout(resolve, 40));
        await nextFrame();
        expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBeGreaterThan(0);

        // Release without dragging: the multi-select (and its highlight) stays.
        window.dispatchEvent(pointer('pointerup', 0, 0));
        await nextFrame();
        expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBeGreaterThan(0);

        // Press on non-block space (editor background, not a handle) must
        // clear the pending selection and its highlight.
        view.dom.dispatchEvent(pointer('pointerdown', 400, 400));
        await nextFrame();
        expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBe(0);
        view.destroy();
    });

    it('does not paint the source highlight on other views', async () => {
        // The engine broadcasts each view's output via a per-view transaction
        // effect (dragTransitionEffect); a second editor must not receive
        // view A's drag source rows as if they were its own.
        const viewA = makeView('- a1\n- a2');
        const viewB = makeView('- b1\n- b2');
        await nextFrame();
        await nextFrame();

        const handleA = viewA.dom.querySelector<HTMLElement>('.md-dragger-handle');
        expect(handleA).not.toBeNull();
        if (!handleA) return;

        handleA.dispatchEvent(pointer('pointerdown', 0, 0));
        window.dispatchEvent(pointer('pointermove', 0, 0));
        window.dispatchEvent(pointer('pointermove', 12, 12));
        await nextFrame();

        expect(viewA.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBeGreaterThan(0);
        expect(viewB.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBe(0);
        viewA.destroy();
        viewB.destroy();
    });

    it('keeps the source highlight across further drag-over moves', async () => {
        // After the drag starts, every subsequent move is a drag_over-only
        // output batch (no drag_source_changed); the highlight must persist.
        const view = makeView('- item one\n- item two');
        await nextFrame();

        const handle = view.dom.querySelector<HTMLElement>('.md-dragger-handle');
        expect(handle).not.toBeNull();
        if (!handle) return;

        handle.dispatchEvent(pointer('pointerdown', 0, 0));
        window.dispatchEvent(pointer('pointermove', 12, 12));
        await nextFrame();
        expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBeGreaterThan(0);

        window.dispatchEvent(pointer('pointermove', 40, 40));
        window.dispatchEvent(pointer('pointermove', 80, 80));
        await nextFrame();
        expect(view.dom.querySelectorAll('.cm-line.md-dragger-drag-source').length).toBeGreaterThan(0);
        view.destroy();
    });

    it('renders handle capsule with block badge and core', async () => {
        const view = makeView('## heading two\nparagraph text');
        await nextFrame();

        const handles = view.dom.querySelectorAll<HTMLElement>('.md-dragger-handle');
        expect(handles.length).toBe(2);

        const badge0 = handles[0].querySelector('.d-handle-badge');
        expect(badge0?.getAttribute('data-icon')).toBe('heading-2');
        expect(handles[0].querySelector('.d-handle-core')).not.toBeNull();

        const badge1 = handles[1].querySelector('.d-handle-badge');
        expect(badge1?.getAttribute('data-icon')).toBe('pilcrow');
        expect(handles[1].querySelector('.d-handle-core')).not.toBeNull();

        view.destroy();
    });

    it('publishes the list indent step as a view CSS variable', async () => {
        const view = makeView('- a\n    - b');
        view.dispatch({ changes: { from: 0, insert: 'x' } });
        await nextFrame();

        // 0.5625em × 4 at the 16px test font.
        expect(view.dom.style.getPropertyValue('--d-list-indent-step')).toBe('36px');
        view.destroy();
    });

    it('does not read computed style while updates are applied', async () => {
        const view = makeView('- a\n    - b');
        await nextFrame();

        const spy = vi.spyOn(window, 'getComputedStyle');
        for (let i = 0; i < 20; i++) {
            view.dispatch({ changes: { from: view.state.doc.length, insert: 'x' } });
        }
        const readsDuringUpdates = spy.mock.calls.length;
        spy.mockRestore();

        expect(readsDuringUpdates).toBe(0);

        // The step is still published, from the measure phase of the next frame.
        view.contentDOM.style.setProperty('--indent-size', '2');
        await nextFrame();
        expect(view.dom.style.getPropertyValue('--d-list-indent-step')).toBe('18px');
        view.destroy();
    });
});
