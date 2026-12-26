import { getIcon } from 'obsidian';
import { GRIP_DOTS_CORE_SIZE_RATIO, HANDLE_CORE_SIZE_RATIO } from '../shared/constants';
import { DRAG_SOURCE_HIGHLIGHT_ATTR, DRAG_SOURCE_STYLE_ATTR, HANDLE_ICON_ATTR } from '../shared/dom-selectors';
import type { DragNDropSettings } from './settings-types';

/** The body classes, attributes, and CSS variables through which styles.css renders the settings. */
export type SettingsPresentation = {
    classes: Record<string, boolean>;
    attributes: Record<string, string>;
    /** An empty value leaves the variable unset, so the stylesheet's fallback applies. */
    cssProps: Record<string, string>;
};

export function settingsPresentation(
    settings: DragNDropSettings,
    state: { isMobile: boolean; mobileDragModeEnabled: boolean },
): SettingsPresentation {
    const visibility = settings.handleVisibility;
    // Touch devices have no hover: the default hover mode keeps handles visible there.
    const handlesVisible = visibility === 'always' || (state.isMobile && visibility === 'hover');
    // A right-side gutter mirrors the offset: the handle sits at the right
    // edge, so the configured shift flips sign to keep the same visual margin
    // as on the left.
    const offset =
        settings.handleGutterPosition === 'right'
            ? -settings.handleHorizontalOffsetPx
            : settings.handleHorizontalOffsetPx;
    const handleColor = settings.handleColorMode === 'theme' ? 'var(--interactive-accent)' : settings.handleColor;
    const size = settings.handleSize;
    let customIcon = '';
    if (settings.handleIcon === 'custom') {
        const icon = getIcon(settings.customHandleIcon);
        if (!icon) throw new Error(`Dragger: custom handle icon "${settings.customHandleIcon}" is not registered`);
        icon.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        customIcon = `url("data:image/svg+xml,${encodeURIComponent(icon.outerHTML)}")`;
    }
    return {
        classes: {
            'd-handles-always': handlesVisible,
            'd-handles-hidden': visibility === 'hidden',
            'd-simple-handles': !settings.enableHandleCapsule,
            'd-mobile-drag-mode-enabled': state.mobileDragModeEnabled,
        },
        attributes: {
            [DRAG_SOURCE_STYLE_ATTR]: settings.selectionVisualStyle,
            [DRAG_SOURCE_HIGHLIGHT_ATTR]: settings.enableBlockSelectionHighlight ? 'on' : 'off',
            [HANDLE_ICON_ATTR]: settings.handleIcon,
        },
        cssProps: {
            '--d-handle-horizontal-offset-px': `${offset}px`,
            '--d-handle-color': handleColor,
            '--d-handle-color-hover': handleColor,
            // Theme mode: leave the variable unset so the drop indicator falls
            // back to the same accent-derived color as the source highlight
            // edge (--d-drag-source-border) in the stylesheet.
            '--d-drop-indicator-color': settings.indicatorColorMode === 'custom' ? settings.indicatorColor : '',
            '--d-handle-size': `${size}px`,
            '--d-handle-core-size': `${Math.round(size * HANDLE_CORE_SIZE_RATIO)}px`,
            '--d-grip-dots-core-size': `${Math.round(size * GRIP_DOTS_CORE_SIZE_RATIO)}px`,
            '--d-custom-handle-icon': customIcon,
        },
    };
}

/**
 * Keeps the settings presented on the body of every document that hosts a Dragger editor: the main window, each
 * pop-out window, and each canvas card's iframe. Obsidian mirrors only part of the main body into card iframes, so
 * each document is presented directly.
 */
export type SettingsPresenterObserver = {
    onDocumentPresented?: (doc: Document) => void;
    onDocumentRemoved?: (doc: Document) => void;
};

export class SettingsPresenter {
    private readonly documents = new Set<Document>();
    private presentation: SettingsPresentation | null = null;

    constructor(private readonly observer: SettingsPresenterObserver = {}) {}

    /** Presents the settings in a document hosting a Dragger editor. Cheap to repeat. */
    presentIn(doc: Document): void {
        if (this.documents.has(doc)) return;
        // Every card edit brings a fresh iframe document; drop the closed ones
        // as new ones arrive, so they can be freed.
        this.forgetClosedDocuments();
        this.documents.add(doc);
        if (this.presentation !== null) show(doc.body, this.presentation);
        this.observer.onDocumentPresented?.(doc);
    }

    get presentedDocuments(): readonly Document[] {
        this.forgetClosedDocuments();
        return [...this.documents];
    }

    update(presentation: SettingsPresentation): void {
        this.presentation = presentation;
        this.forgetClosedDocuments();
        for (const doc of this.documents) show(doc.body, presentation);
    }

    /** Removes the presentation from every document, and presents nothing until the next update. */
    clear(): void {
        const presentation = this.presentation;
        if (presentation !== null) {
            for (const doc of this.documents) {
                const body = doc.body;
                for (const name of Object.keys(presentation.classes)) body.classList.remove(name);
                for (const name of Object.keys(presentation.attributes)) body.removeAttribute(name);
                for (const name of Object.keys(presentation.cssProps)) body.style.removeProperty(name);
            }
        }
        const documents = [...this.documents];
        this.documents.clear();
        this.presentation = null;
        for (const doc of documents) this.observer.onDocumentRemoved?.(doc);
    }

    // A closed pop-out window, or a card that stopped editing.
    private forgetClosedDocuments(): void {
        for (const doc of this.documents) {
            if (doc.defaultView !== null) continue;
            this.documents.delete(doc);
            this.observer.onDocumentRemoved?.(doc);
        }
    }
}

// Standard DOM only: a card iframe's elements come from another realm, which
// need not carry Obsidian's element helpers (setCssProps and friends).
function show(body: HTMLElement, presentation: SettingsPresentation): void {
    for (const [name, on] of Object.entries(presentation.classes)) body.classList.toggle(name, on);
    for (const [name, value] of Object.entries(presentation.attributes)) body.setAttribute(name, value);
    for (const [name, value] of Object.entries(presentation.cssProps)) {
        if (value === '') body.style.removeProperty(name);
        else body.style.setProperty(name, value);
    }
}
