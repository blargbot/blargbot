import { config } from '@blargbot/config';
import { AmqpConnection, getBBTagChannel } from '@blargbot/contracts';
import { createLogger } from '@blargbot/logger';

const logger = createLogger(config, 'BBR');
logger.setGlobal();

const amqp = new AmqpConnection(config.amqp.url, { logger });
const amqpChannel = amqp.createChannel();

const bbtag = await getBBTagChannel(amqpChannel);

await bbtag.handleExecute(async message => {

});
await bbtag.handleResume(async message => {

});
