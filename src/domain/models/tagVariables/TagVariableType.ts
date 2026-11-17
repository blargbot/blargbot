export type TagVariableType = typeof TagVariableType[keyof typeof TagVariableType];
// eslint-disable-next-line @typescript-eslint/naming-convention, no-useless-assignment
export const TagVariableType = Object.freeze({
    TEMP: 'TEMP',
    AUTHOR: 'AUTHOR',
    GLOBAL: 'GLOBAL',
    GUILD_CC: 'GUILD_CC',
    GUILD_TAG: 'GUILD_TAG',
    LOCAL_TAG: 'LOCAL_TAG',
    LOCAL_CC: 'LOCAL_CC'
});
