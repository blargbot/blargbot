import { createApp } from '@blargbot/app-host';

import { init } from './init.js';

await using app = createApp();

await using _service = await init({

});

await app.ready();

await app.waitForExit();
