import { FormatString } from '@blargbot/formatting';

export const templates = FormatString.defineTree('cluster.eventLog', t => ({
    events: {
        timeoutAdded: 'ℹ️ User Was Timed Out',
        timeoutRemoved: 'ℹ️ User Timeout Was Removed',
        banned: 'ℹ️ User was banned',
        unbanned: 'ℹ️ User Was Unbanned',
        kicked: 'ℹ️ User Was Kicked',
        joined: 'ℹ️ User Joined',
        left: 'ℹ️ User Left',
        messageDeleted: 'ℹ️ Message Deleted',
        messageUpdated: 'ℹ️ Message Updated',
        roleRemoved: 'ℹ️ Special Role Removed',
        roleAdded: 'ℹ️ Special Role Added',
        nameUpdated: 'ℹ️ Name Updated',
        avatarUpdated: 'ℹ️ Avatar Updated'
    },
    embed: {
        description: {
            avatarUpdated: '➡️ Old avatar\n⬇️ New avatar',
            bulkDelete: 'Bulk Message Delete',
            nameUpdated: 'Name changed.'
        },
        field: {
            reason: {
                name: 'Reason',
                value: t<{ reason: string; }>('{reason}')
            },
            message: {
                name: 'Message Id',
                value: t<{ messageId: bigint; }>('{messageId}')
            },
            channel: {
                name: 'Channel',
                value: t<{ channelIds: Iterable<bigint>; }>('{channelIds#map(<#{}>)#join(\n)}')
            },
            oldName: {
                name: 'Old Name',
                value: t<{ name: string; }>('{name}')
            },
            newName: {
                name: 'New Name',
                value: t<{ name: string; }>('{name}')
            },
            role: {
                name: 'Role',
                value: t<{ roleId: bigint; }>('<@&{roleId}> ({roleId})')
            },
            moderator: {
                name: 'Moderator',
                value: t<{ userId: bigint; }>('<@{userId}> ({userId})')
            },
            created: {
                name: 'Created',
                value: t<{ time: Temporal.Instant; }>('<t:{time.epochMilliseconds#divide(1000)#floor}:f>')
            },
            until: {
                name: 'Until',
                value: t<{ time: Temporal.Instant; }>('<t:{time.epochMilliseconds#divide(1000)#floor}:f>')
            },
            count: {
                name: 'Count',
                value: t<{ count: number; }>('{count}')
            },
            content: {
                name: {
                    old: {
                        unavailable: 'Old Message (Unavailable)',
                        empty: 'Old Message (Empty)',
                        default: 'Old Message'
                    },
                    new: {
                        unavailable: 'New Message (Unavailable)',
                        empty: 'New Message (Empty)',
                        default: 'New Message'
                    },
                    current: {
                        unavailable: 'Content (Unavailable)',
                        empty: 'Content (Empty)',
                        default: 'Content'
                    }
                },
                value: {
                    unavailable: 'This message wasn\'t logged. ChatLogging was off when it was sent, or it is older than 2 weeks',
                    empty: 'This message has no content. It had either an attachment or an embed',
                    default: t<{ content: string; }>('{content#overflow(1024|... (too long to display))}')
                }
            }
        }

    }
}));
