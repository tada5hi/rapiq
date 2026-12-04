import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    // Nest resolves constructor dependencies from emitted design-type
    // metadata, which the default transform (Oxc) does not produce.
    oxc: false,
    plugins: [
        swc.vite({
            jsc: {
                parser: { syntax: 'typescript', decorators: true },
                transform: { legacyDecorator: true, decoratorMetadata: true },
                target: 'es2022',
            },
        }),
    ],
    test: {
        globals: true,
        environment: 'node',
        setupFiles: ['reflect-metadata'],
        include: ['test/unit/**/*.spec.ts'],
    },
});
