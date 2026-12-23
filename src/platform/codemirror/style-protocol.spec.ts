import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'styles.css'), 'utf8');

describe('drag target styles', () => {
    it('styles valid external note targets with the accent color', () => {
        expect(css).toContain('.obsidian-dragger-external-target');
        expect(css).toMatch(/\.obsidian-dragger-external-target\s*\{[^}]*var\(--interactive-accent\)/);
    });
});

describe('mobile gutter layout', () => {
    it('reserves mobile rail space and cancels the negative phone gutter margin', () => {
        expect(css).toMatch(/body\.is-mobile[^{}]*\.md-dragger-gutter\s*\{[^}]*width: var\(--d-mobile-gutter-width\)/);
        expect(css).toMatch(
            /\.is-phone[^{}]*\.cm-gutters-before:has\(> \.md-dragger-gutter\)\s*\{\s*margin-inline-start: 0/,
        );
        expect(css).toMatch(
            /body\.is-mobile:not\(\.d-mobile-drag-mode-enabled\)[^{}]*\.md-dragger-handle\s*\{[^}]*display:\s*none/,
        );
    });
});

describe('gutter layout', () => {
    it('mirrors the physical handle offset and edge shift in RTL editors', () => {
        expect(css).toMatch(/:dir\(rtl\) \.cm-gutters-before \.md-dragger-gutter\s*\{[^}]*--d-handle-edge-shift: var/);
        expect(css).toMatch(/:dir\(rtl\) \.cm-gutters-after \.md-dragger-gutter\s*\{[^}]*--d-handle-edge-shift: -100%/);
    });
});

describe('simple handles', () => {
    it('hides the block type badge and keeps a transparent capsule as the press target', () => {
        expect(css).toMatch(
            /body\.d-simple-handles \.d-handle-capsule[^{]*\{[^}]*border-color: transparent[^}]*background: transparent/,
        );
        expect(css).toMatch(/body\.d-simple-handles \.d-handle-badge\s*\{[^}]*display: none/);
        expect(css).not.toMatch(/body\.d-simple-handles \.d-handle-capsule[^{]*\{[^}]*display: contents/);
    });
});
