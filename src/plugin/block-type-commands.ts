import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { editorInfoField } from 'obsidian';
import {
    detectBlock,
    parseLine,
    planConvert,
    planDelete,
    selectOne,
    type ConvertTo,
    type Block,
    BlockType,
} from 'md-dragger/domain';

export function convertCurrentBlockType(view: EditorView, conversion: ConvertTo, lineNumber?: number): boolean {
    const block = getBlockAt(view, lineNumber);
    if (!block) return false;

    if ('template' in conversion) {
        const variables = { ...conversion.variables };
        // The engine reads the variable map by key, so pass only explicit values.
        Object.setPrototypeOf(variables, null);
        conversion = { ...conversion, variables };
    }
    const changes = planConvert({
        doc: view.state.doc,
        block,
        to: conversion,
    });
    if (changes.length === 0) return false;

    view.dispatch({
        changes,
        scrollIntoView: false,
    });
    return true;
}

export function deleteCurrentBlock(view: EditorView, lineNumber?: number): boolean {
    const block = getBlockAt(view, lineNumber);
    if (!block) return false;

    const result = planDelete({
        doc: view.state.doc,
        selection: selectOne(block),
        tabSize: view.state.facet(EditorState.tabSize),
    });
    if ('type' in result) return false;

    view.dispatch({
        changes: result.changes,
        scrollIntoView: false,
    });
    return true;
}

export async function copyBlockLink(view: EditorView, lineNumber?: number): Promise<string | null> {
    const block = getBlockAt(view, lineNumber);
    if (!block) return null;
    const doc = view.state.doc;
    let endLine = doc.line(block.lines.endLine);
    if (block.type === BlockType.Blockquote) {
        const tabSize = view.state.facet(EditorState.tabSize);
        // Dragger moves individual quote lines, but Obsidian links to the whole quote.
        while (endLine.number < doc.lines) {
            const nextLine = doc.line(endLine.number + 1);
            if (parseLine(nextLine.text, tabSize).quote.depth === 0) break;
            endLine = nextLine;
        }
    }
    const needsBlankLine = [BlockType.Blockquote, BlockType.Callout, BlockType.Table].includes(block.type);
    const standalone = needsBlankLine || block.type === BlockType.CodeBlock;
    let followingLine = endLine.number + 1;
    while (standalone && followingLine <= doc.lines && !doc.line(followingLine).text.trim()) followingLine += 1;

    const existingId = standalone
        ? (followingLine <= doc.lines ? doc.line(followingLine).text : '').match(/^\^([a-zA-Z0-9-]+)\s*$/)?.[1]
        : endLine.text.match(/(?:^|\s)\^([a-zA-Z0-9-]+)$/)?.[1];
    const id = existingId ?? Math.random().toString(36).slice(2, 8);
    const prefix = needsBlankLine ? '\n\n' : standalone ? '\n' : ' ';
    const suffix = needsBlankLine && followingLine === endLine.number + 1 && followingLine <= doc.lines ? '\n' : '';

    const info = view.state.field(editorInfoField, false);
    let linkText: string;
    if (info?.file && info.app?.fileManager) {
        linkText = info.app.fileManager.generateMarkdownLink(info.file, '', `#^${id}`);
    } else if (info?.file?.basename) {
        linkText = `[[${info.file.basename}#^${id}]]`;
    } else {
        linkText = `[[#^${id}]]`;
    }

    if (typeof navigator === 'undefined' || !navigator.clipboard) return null;
    try {
        await navigator.clipboard.writeText(linkText);
        if (view.state.doc !== doc) return null;
        if (!existingId) {
            view.dispatch({
                changes: { from: endLine.to, insert: `${prefix}^${id}${suffix}` },
                scrollIntoView: false,
            });
        }
        return linkText;
    } catch {
        return null;
    }
}

export async function copyCurrentBlock(view: EditorView, lineNumber?: number): Promise<boolean> {
    const block = getBlockAt(view, lineNumber);
    if (!block) return false;
    const from = view.state.doc.line(block.lines.startLine).from;
    const to = view.state.doc.line(block.lines.endLine).to;
    const text = view.state.doc.sliceString(from, to);
    if (typeof navigator === 'undefined' || !navigator.clipboard) return false;
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}

export async function cutCurrentBlock(view: EditorView, lineNumber?: number): Promise<boolean> {
    const copied = await copyCurrentBlock(view, lineNumber);
    if (!copied) return false;
    return deleteCurrentBlock(view, lineNumber);
}

function getBlockAt(view: EditorView, lineNumber?: number): Block | null {
    const resolved = lineNumber ?? view.state.doc.lineAt(view.state.selection.main.head).number;
    return detectBlock(view.state.doc, resolved, {
        tabSize: view.state.facet(EditorState.tabSize),
    });
}
