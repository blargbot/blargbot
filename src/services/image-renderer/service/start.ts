import { createApp } from '@blargbot/app-host';
import { getImageChannel } from '@blargbot/image-renderer-common';
import { resourceDirectory } from '@blargbot/res';

import { createImageGenerator } from './createImageGenerator.js';
import { init } from './init.js';

await using app = createApp();

await using images = getImageChannel(app.amqp);

const generator = createImageGenerator({
    fetch,
    apiToken: app.config.blargbotApi.token,
    apiUri: app.config.blargbotApi.base,
    resourceDirectory
});

await using _service = init({
    generator,
    images
});

await app.ready();

await app.waitForExit();
