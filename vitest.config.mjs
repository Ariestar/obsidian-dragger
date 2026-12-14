import { createRequire } from 'node:module';
import { defineConfig } from 'vitest/config';

const require = createRequire(import.meta.url);

export default defineConfig({
    resolve: {
        alias: {
            obsidian: require.resolve('./src/test-obsidian-stub.ts'),
            // The dev-time link to the sibling md-dragger checkout resolves its
            // CodeMirror peers from md-dragger's own node_modules. Alias them
            // back to this project's instances so instanceof checks stay valid.
            '@codemirror/state': require.resolve('@codemirror/state'),
            '@codemirror/view': require.resolve('@codemirror/view'),
        },
    },
    test: {
        include: ['src/**/*.spec.ts'],
        globals: false,
        environment: 'node',
        setupFiles: ['src/test-setup.ts'],
        server: {
            deps: {
                // Force vitest to transform md-dragger instead of externalizing
                // it. When installed from the registry it lives inside the pnpm
                // virtual store, so its realpath is under node_modules and vite
                // would otherwise load it natively — bypassing the CodeMirror
                // aliases above and splitting the @codemirror/state instances.
                inline: ['md-dragger'],
            },
        },
    },
});
