import { Codec } from '@blargbot/codec';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const SwitchDiscordShardsMessage = Codec.strictObject({
    groupId: Codec.string
});
export type SwitchDiscordShardsMessage = Codec.Infer<typeof SwitchDiscordShardsMessage>;
