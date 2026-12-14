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

describe('gutter layout', () => {
    it('mirrors the physical handle offset and edge shift in RTL editors', () => {
        expect(css).toMatch(/:dir\(rtl\) \.cm-gutters-before \.md-dragger-gutter\s*\{[^}]*--d-handle-edge-shift: var/);
        expect(css).toMatch(/:dir\(rtl\) \.cm-gutters-after \.md-dragger-gutter\s*\{[^}]*--d-handle-edge-shift: -100%/);
    });
});
