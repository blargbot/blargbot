/* eslint-disable no-useless-assignment, @typescript-eslint/naming-convention */
import { Codec } from '@blargbot/codec';
import type { RequestGuildMembers } from '@discordeno/types';
import { GatewayOpcodes } from '@discordeno/types';

import { SetDiscordPresenceMessage } from './SetDiscordPresence.js';

export type DiscordGatewaySendPayload = Codec.Infer<typeof DiscordGatewaySendPayload>;
export const DiscordGatewaySendPayload = Codec.taggedUnion('op', [
    Codec.object({
        op: Codec.literal(GatewayOpcodes.RequestGuildMembers),
        d: Codec.object({
            guildId: Codec.uint64,
            query: Codec.string.optional(),
            limit: Codec.uint32,
            presences: Codec.boolean.optional(),
            userIds: Codec.uint64.array().optional(),
            nonce: Codec.string.optional()
        }) satisfies Codec<RequestGuildMembers>
    }),
    Codec.object({
        op: Codec.literal(GatewayOpcodes.RequestSoundboardSounds),
        d: Codec.object({
            guild_ids: Codec.uint64.array()
        })
    }),
    Codec.object({
        op: Codec.literal(43),
        d: Codec.object({
            guild_id: Codec.uint64,
            fields: Codec.string.array()
        })
    }),
    Codec.object({
        op: Codec.literal(GatewayOpcodes.VoiceStateUpdate),
        d: Codec.object({
            guild_id: Codec.uint64,
            channel_id: Codec.uint64.nullable(),
            self_mute: Codec.boolean,
            self_deaf: Codec.boolean
        })
    }),
    Codec.object({
        op: Codec.literal(GatewayOpcodes.PresenceUpdate),
        d: SetDiscordPresenceMessage
    })
]);
export type DiscordGatewayRequest = Codec.Infer<typeof DiscordGatewayRequest>;
export const DiscordGatewayRequest = Codec.object({
    payload: Codec.object({
        op: Codec.number,
        d: Codec.unknown()
    }),
    shardId: Codec.uint32,
    totalShards: Codec.uint32
});
