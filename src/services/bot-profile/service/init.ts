import { createHash } from 'node:crypto';

import type { Logger } from '@blargbot/app-host';
import type { DiscordGatewayClient } from '@blargbot/discord-gateway';
import type { RestManager } from '@discordeno/rest';
import { ActivityTypes } from '@discordeno/types';

export interface Options {
    readonly profiles: {
        readonly holidays: Record<`${number}-${number}`, readonly Profile[]>;
        readonly normal: readonly Profile[];
    };
    readonly activities: {
        readonly holidays: Record<`${number}-${number}`, string[]>;
        readonly normal: string[];
    };
    readonly discord: RestManager;
    readonly gateway: DiscordGatewayClient;
    readonly logger: Logger;
}

export function init(options: Options): AsyncDisposable {
    const { profiles, activities, discord, gateway, logger } = options;

    const stack = new AsyncDisposableStack();
    stack.defer(() => clearTimeout(timeout));
    let timeout = setTimeout(tick, timeToNextTick());
    let active = Promise.resolve();
    stack.defer(() => active);

    return stack;

    function tick(): void {
        logger.info('Updating profile & presence');
        active = setProfile(getInvocationId());
        if (!stack.disposed)
            timeout = setTimeout(tick, timeToNextTick());
    }

    async function setProfile(invocationId: number): Promise<void> {
        const now = Temporal.Now.plainDateISO();
        const key = `${now.month}-${now.day}` as const;
        const profile = pickRandom(invocationId, profiles.holidays[key] ?? profiles.normal);
        if (profile !== undefined) {
            await discord.editBotProfile({
                avatar: profile.avatar,
                banner: profile.banner
            }).catch(error => logger.error('Failed to edit profile', profile, error));
        }
        const activitySet = activities.holidays[key] ?? activities.normal;
        const activity = activitySet.at(invocationId % activitySet.length);
        if (activity !== undefined) {
            await gateway.setPresence({
                afk: false,
                since: null,
                status: 'online',
                activities: [{
                    name: activity,
                    type: ActivityTypes.Custom,
                    state: activity
                }]
            }).catch(error => logger.error('Failed to set activity', activity, error));
        }
    }
}

export interface Profile {
    readonly avatar?: string;
    readonly banner?: string;
}

const tickIntervalMs = 15 * 60 * 1000;

function timeToNextTick(): number {
    const now = Temporal.Now.instant().epochMilliseconds;
    const next = (Math.floor(now / tickIntervalMs) + 1) * tickIntervalMs;
    return next - now;
}

function getInvocationId(): number {
    return Math.floor(Temporal.Now.instant().epochMilliseconds / tickIntervalMs);
}

function pickRandom<T>(seed: number, values: readonly T[]): T | undefined {
    if (values.length === 0)
        return undefined;

    const hash = createHash('md5');
    hash.update(seed.toString());
    const index = Math.floor(parseInt(hash.digest('hex'), 16)) % values.length;
    return values[index];
}
