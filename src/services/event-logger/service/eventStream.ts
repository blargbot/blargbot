import type { ChatLogMessage } from '@blargbot/domain';
import type { DiscordEmbed } from '@discordeno/types';

export interface DiscordLoggedEvent {
    channelId: bigint;
    embed: DiscordEmbed;
}

export interface MessageLogService {
    findMessage(messageId: bigint): Promise<ChatLogMessage | null>;
}
