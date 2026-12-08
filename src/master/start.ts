import { config } from '@blargbot/config';
import { createLogger } from '@blargbot/logger';
import { MasterWorker } from '@blargbot/master';

const logger = createLogger(config, 'MS');
logger.setGlobal();

Error.stackTraceLimit = 100;
await new MasterWorker(logger, config, fetch, {})
    .start();
