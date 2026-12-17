/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-useless-assignment */
import { Codec } from '@blargbot/codec';

export interface SampleNotification extends Codec.Infer<typeof SampleNotification> { }
export const SampleNotification = Codec.strictObject({
    type: Codec.enum(['ALLOW', 'DENY'])
});
