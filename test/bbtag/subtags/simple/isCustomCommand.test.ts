import { IsCustomCommandSubtag } from '@blargbot/bbtag-engine/subtags';

import { runSubtagTests } from '../SubtagTestSuite.js';

await runSubtagTests({
    subtag: new IsCustomCommandSubtag(),
    argCountBounds: { min: 0, max: 0 },
    names: ['isCustomCommand', 'isCC'],
    cases: [
        {
            code: '{iscc}',
            expected: 'true',
            setup(ctx) {
                ctx.root.setup(m => m.isCC).returns(true).mustHappen(1);
            }
        },
        {
            code: '{iscc}',
            expected: 'false',
            setup(ctx) {
                ctx.root.setup(m => m.isCC).returns(false).mustHappen(1);
            }
        }
    ]
});
