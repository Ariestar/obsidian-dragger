import { MarkdownView, Notice, Platform, Plugin, setIcon } from 'obsidian';
import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { dragHandleExtension } from '../platform/codemirror/obsidian-dragger';
import { DragNDropSettingTab } from './settings';
import { SettingsPresenter, settingsPresentation } from './settings-presentation';
import type { DragNDropSettings } from './settings-types';
import { migrateSettings } from './settings-migrations';
import { registerMobileToolbarCommands } from './mobile-toolbar-commands';
import { openBlockTypeMenu } from './block-type-menu';
import { t } from './i18n';

export default class DragNDropPlugin extends Plugin {
    settings: DragNDropSettings;
    // The editor extension hands it each document that hosts an editor.
    readonly settingsPresenter = new SettingsPresenter({
        onDocumentPresented: (doc) => this.watchEditorDocument(doc),
        onDocumentRemoved: (doc) => this.unlockDocument(doc),
    });
    private readonly editorExtensions: Extension[] = [];
    private appliedGutterPosition?: DragNDropSettings['handleGutterPosition'];
    private mobileDragModeActionByView = new WeakMap<MarkdownView, HTMLElement>();
    private readonly mobileDragModeActionEls = new Set<HTMLElement>();
    private mobileDragModeEnabled = false;
    private readonly mobileDragModeListeners = new Set<(enabled: boolean) => void>();
    private readonly lockedDocuments = new Map<
        Document,
        { selectStart: (event: Event) => void; selectionChange: () => void }
    >();

    async onload() {
        await this.loadSettings();

        // 注册编辑器扩�?
        this.editorExtensions[0] = dragHandleExtension(this);
        this.registerEditorExtension(this.editorExtensions);
        this.appliedGutterPosition = this.settings.handleGutterPosition;
        registerMobileToolbarCommands(this);
        this.app.workspace.onLayoutReady(() => this.registerMobileDragModeActions());
        this.registerEvent(this.app.workspace.on('layout-change', () => this.registerMobileDragModeActions()));
        this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.registerMobileDragModeActions()));
        this.registerEvent(this.app.workspace.on('file-open', () => this.registerMobileDragModeActions()));
        // 添加设置面板
        this.addSettingTab(new DragNDropSettingTab(this.app, this));
    }

    onunload() {
        this.setMobileDragModeEnabled(false);
        this.settingsPresenter.clear();
        for (const actionEl of this.mobileDragModeActionEls) {
            actionEl.remove();
        }
        this.mobileDragModeActionEls.clear();
    }

    async loadSettings() {
        this.settings = migrateSettings(await this.loadData());
        await this.saveData(this.settings);
        this.applySettings();
    }

    async saveSettings() {
        this.applySettings();
        await this.saveData(this.settings);
    }

    applySettings() {
        if (!this.settings.enableMobileTextLongPressDrag && this.mobileDragModeEnabled) {
            this.setMobileDragModeEnabled(false);
            return;
        }
        this.settingsPresenter.update(
            settingsPresentation(this.settings, {
                isMobile: Platform.isMobile,
                mobileDragModeEnabled: this.mobileDragModeEnabled,
            }),
        );
        if (
            this.appliedGutterPosition !== undefined &&
            this.appliedGutterPosition !== this.settings.handleGutterPosition
        ) {
            this.editorExtensions[0] = dragHandleExtension(this);
            this.app.workspace.updateOptions();
            this.appliedGutterPosition = this.settings.handleGutterPosition;
        }
        this.syncMobileDragModeActionVisibility();
    }

    // Called when a drop commits. Drives mobile-mode auto-disable.
    notifyDragDrop(): void {
        if (!Platform.isMobile) return;
        if (this.settings.disableMobileDragModeAfterDrop === false) return;
        this.setMobileDragModeEnabled(false);
    }

    notifyPartialDrop(): void {
        new Notice(t().partialNoteDrop);
    }

    openBlockMenu(view: EditorView, event: MouseEvent | PointerEvent, lineNumber: number): void {
        openBlockTypeMenu(view, event, this.settings, lineNumber);
    }

    isMobileDragModeEnabled(): boolean {
        return this.mobileDragModeEnabled;
    }

    isMobilePlatform(): boolean {
        return Platform.isMobile;
    }

    onMobileDragModeChange(listener: (enabled: boolean) => void): () => void {
        this.mobileDragModeListeners.add(listener);
        return () => {
            this.mobileDragModeListeners.delete(listener);
        };
    }

    toggleMobileDragMode(): boolean {
        if (!this.settings.enableMobileTextLongPressDrag) {
            this.setMobileDragModeEnabled(false);
            return false;
        }
        this.setMobileDragModeEnabled(!this.mobileDragModeEnabled);
        return this.mobileDragModeEnabled;
    }

    private setMobileDragModeEnabled(enabled: boolean): void {
        if (this.mobileDragModeEnabled === enabled) return;
        this.mobileDragModeEnabled = enabled;
        for (const listener of this.mobileDragModeListeners) listener(enabled);
        if (enabled) {
            this.dismissActiveMobileInput();
            this.installMobileSelectionLock();
        } else {
            this.removeMobileSelectionLock();
        }
        this.applySettings();
        this.syncMobileDragModeActionIcons();
    }

    private watchEditorDocument(doc: Document): void {
        if (this.mobileDragModeEnabled) this.lockDocument(doc);
    }

    private lockDocument(doc: Document): void {
        if (this.lockedDocuments.has(doc)) return;
        // Capture phase so we win over editor selection handlers.
        const selectStart = (event: Event) => {
            if (this.mobileDragModeEnabled) event.preventDefault();
        };
        const selectionChange = () => {
            if (this.mobileDragModeEnabled) this.clearNativeSelection(doc);
        };
        this.lockedDocuments.set(doc, { selectStart, selectionChange });
        doc.addEventListener('selectstart', selectStart, true);
        doc.addEventListener('selectionchange', selectionChange, true);
    }

    private installMobileSelectionLock(): void {
        if (!Platform.isMobile) return;
        this.lockDocument(activeDocument);
        for (const doc of this.settingsPresenter.presentedDocuments) this.lockDocument(doc);
        this.clearNativeSelection(activeDocument);
    }

    private unlockDocument(doc: Document): void {
        const handlers = this.lockedDocuments.get(doc);
        if (!handlers) return;
        doc.removeEventListener('selectstart', handlers.selectStart, true);
        doc.removeEventListener('selectionchange', handlers.selectionChange, true);
        this.lockedDocuments.delete(doc);
    }

    private removeMobileSelectionLock(): void {
        for (const doc of [...this.lockedDocuments.keys()]) this.unlockDocument(doc);
    }

    private clearNativeSelection(doc: Document = activeDocument): void {
        try {
            const selection = doc.defaultView?.getSelection?.();
            if (selection && selection.rangeCount > 0) selection.removeAllRanges();
        } catch {
            // ignore selection clear failures on limited mobile webviews
        }
    }

    private dismissActiveMobileInput(): void {
        if (!Platform.isMobile) return;
        const win = activeWindow as typeof window;
        const active = activeDocument.activeElement;
        if (!(active instanceof win.HTMLElement)) return;
        const shouldBlur =
            active.instanceOf(win.HTMLInputElement) ||
            active.instanceOf(win.HTMLTextAreaElement) ||
            active.isContentEditable ||
            !!active.closest('.cm-content');
        if (!shouldBlur) return;
        active.blur();
        this.clearNativeSelection();
    }

    private registerMobileDragModeActions(): void {
        if (!Platform.isMobile) return;
        if (!this.isMobileDragModeToggleEnabled()) {
            this.removeMobileDragModeActions();
            return;
        }

        for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
            const view = leaf.view;
            if (!(view instanceof MarkdownView)) continue;

            const existingActionEl = this.mobileDragModeActionByView.get(view);
            if (existingActionEl?.isConnected) continue;
            if (existingActionEl) {
                this.mobileDragModeActionEls.delete(existingActionEl);
            }

            const actionEl = view.addAction(
                this.getMobileDragModeActionIcon(),
                this.getMobileDragModeActionTitle(),
                (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    this.toggleMobileDragMode();
                },
            );
            this.mobileDragModeActionByView.set(view, actionEl);
            this.mobileDragModeActionEls.add(actionEl);
            this.syncMobileDragModeActionEl(actionEl);
        }
    }

    private syncMobileDragModeActionVisibility(): void {
        if (!Platform.isMobile) return;
        if (!this.isMobileDragModeToggleEnabled()) {
            this.removeMobileDragModeActions();
            return;
        }
        this.registerMobileDragModeActions();
    }

    private removeMobileDragModeActions(): void {
        for (const actionEl of Array.from(this.mobileDragModeActionEls)) {
            actionEl.remove();
        }
        this.mobileDragModeActionEls.clear();
        this.mobileDragModeActionByView = new WeakMap<MarkdownView, HTMLElement>();
    }

    private syncMobileDragModeActionIcons(): void {
        for (const actionEl of Array.from(this.mobileDragModeActionEls)) {
            if (!actionEl.isConnected) {
                this.mobileDragModeActionEls.delete(actionEl);
                continue;
            }
            this.syncMobileDragModeActionEl(actionEl);
        }
    }

    private syncMobileDragModeActionEl(actionEl: HTMLElement): void {
        const title = this.getMobileDragModeActionTitle();
        setIcon(actionEl, this.getMobileDragModeActionIcon());
        actionEl.setAttribute('aria-label', title);
        actionEl.setAttribute('aria-pressed', String(this.mobileDragModeEnabled));
        actionEl.setAttribute('title', title);
    }

    private getMobileDragModeActionIcon(): string {
        return this.mobileDragModeEnabled ? 'check' : 'hand';
    }

    private getMobileDragModeActionTitle(): string {
        return this.mobileDragModeEnabled ? 'Drag mode enabled' : 'Drag mode disabled';
    }

    private isMobileDragModeToggleEnabled(): boolean {
        return this.settings.enableMobileTextLongPressDrag && this.settings.mobileDragModeToggleEnabled;
    }
}
