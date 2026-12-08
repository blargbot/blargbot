import { handleGuildCreate as GUILD_CREATE } from './GUILD_CREATE.js';
import { handleGuildDelete as GUILD_DELETE } from './GUILD_DELETE.js';
import { handleGuildMemberAdd as GUILD_MEMBER_ADD } from './GUILD_MEMBER_ADD.js';
import { handleGuildMemberRemove as GUILD_MEMBER_REMOVE } from './GUILD_MEMBER_REMOVE.js';
import { handleGuildMemberUpdate as GUILD_MEMBER_UPDATE } from './GUILD_MEMBER_UPDATE.js';
import { handleGuildMembersChunk as GUILD_MEMBERS_CHUNK } from './GUILD_MEMBERS_CHUNK.js';
import { handleRoleCreate as GUILD_ROLE_CREATE } from './GUILD_ROLE_CREATE.js';
import { handleRoleDelete as GUILD_ROLE_DELETE } from './GUILD_ROLE_DELETE.js';
import { handleRoleUpdate as GUILD_ROLE_UPDATE } from './GUILD_ROLE_UPDATE.js';
import { handleGuildUpdate as GUILD_UPDATE } from './GUILD_UPDATE.js';
import { handleUserUpdate as USER_UPDATE } from './USER_UPDATE.js';

const handlers = {
    GUILD_CREATE,
    GUILD_UPDATE,
    GUILD_DELETE,
    USER_UPDATE,
    GUILD_MEMBER_ADD,
    GUILD_MEMBER_UPDATE,
    GUILD_MEMBER_REMOVE,
    GUILD_MEMBERS_CHUNK,
    GUILD_ROLE_CREATE,
    GUILD_ROLE_UPDATE,
    GUILD_ROLE_DELETE
};
export default handlers;
