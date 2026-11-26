import fs from 'node:fs/promises';
import path from 'node:path';
import { describe } from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
for await (const tsFile of fs.glob(`${root}/*/**/*.test.ts`)) {
    const jsFile = `${tsFile.slice(0, -3)}.js`;
    if (jsFile !== import.meta.filename) {
        await describe(path.relative(root, jsFile), () => import(jsFile));
    }
}
