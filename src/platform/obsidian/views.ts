import type { EditorView } from '@codemirror/view';
import type { App, MarkdownView, TFile } from 'obsidian';

type MarkdownViewWithCm = MarkdownView & {
    editor?: {
        cm?: EditorView;
    };
};

export function getCodeMirrorView(markdownView: MarkdownView): EditorView | null {
    const maybeView = (markdownView as MarkdownViewWithCm).editor?.cm;
    return maybeView ?? null;
}

export function getCodeMirrorViewForFile(app: App, file: TFile): EditorView | null {
    for (const leaf of app.workspace.getLeavesOfType('markdown')) {
        if (leaf.view.getViewType?.() !== 'markdown') continue;
        const markdownView = leaf.view as MarkdownView;
        if (markdownView.file?.path !== file.path) continue;

        const editorView = getCodeMirrorView(markdownView);
        if (editorView) return editorView;
    }
    return null;
}

export function getMarkdownViewAtElement(app: App, element: Element): MarkdownView | null {
    for (const leaf of app.workspace.getLeavesOfType('markdown')) {
        const view = leaf.view;
        if (view.getViewType?.() === 'markdown' && view.containerEl.contains(element)) {
            return view as MarkdownView;
        }
    }
    return null;
}
