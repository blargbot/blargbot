import type { TagVariableType } from './TagVariableType.js';

export type TagVariableScope =
    | GuildCCVariableScope
    | GuildTagVariableScope
    | AuthorVariableScope
    | GlobalVariableScope
    | LocalCCVariableScope
    | LocalTagVariableScope
    | TemporaryTagVariableScope

export type TagVariableScopeFilter = {
    [T in TagVariableScope as T['type']]: ToTagVariableScopeFilter<T>;
}[TagVariableScope['type']]

type ToTagVariableScopeFilter<T extends TagVariableScope> =
    & { readonly type: T['type']; }
    & { [P in Exclude<keyof T, 'type'>]?: T[P] | ReadonlyArray<T[P]> }

export interface GuildCCVariableScope {
    readonly type: typeof TagVariableType.GUILD_CC;
    readonly guildId: string;
}

export interface GuildTagVariableScope {
    readonly type: typeof TagVariableType.GUILD_TAG;
    readonly guildId: string;
}

export interface AuthorVariableScope {
    readonly type: typeof TagVariableType.AUTHOR;
    readonly authorId: string;
}

export interface GlobalVariableScope {
    readonly type: typeof TagVariableType.GLOBAL;
}

export interface LocalTagVariableScope {
    readonly type: typeof TagVariableType.LOCAL_TAG;
    readonly name: string;
}

export interface LocalCCVariableScope {
    readonly type: typeof TagVariableType.LOCAL_CC;
    readonly guildId: string;
    readonly name: string;
}

export interface TemporaryTagVariableScope {
    readonly type: typeof TagVariableType.TEMP;
    readonly id: string;
}
