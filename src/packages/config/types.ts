/* eslint-disable no-useless-assignment */
/* eslint-disable @typescript-eslint/naming-convention */
import z from 'zod';

export type AmqpConfiguration = z.infer<typeof AmqpConfiguration>;
export const AmqpConfiguration = z.object({
    url: z.string()
}).readonly();

export type RethinkConfiguration = z.infer<typeof RethinkConfiguration>;
export const RethinkConfiguration = z.object({
    host: z.string(),
    port: z.number(),
    db: z.string(),
    user: z.string(),
    password: z.string()
}).readonly();

export type SequelizeConfiguration = z.infer<typeof SequelizeConfiguration>;
export const SequelizeConfiguration = z.object({
    host: z.string().optional(),
    pool: z.object({
        max: z.number(),
        min: z.number(),
        acquire: z.number(),
        idle: z.number()
    }).readonly()
}).readonly();

export type ClusterWorkerConfiguration = z.infer<typeof ClusterWorkerConfiguration>;
export const ClusterWorkerConfiguration = z.object({
    max: z.number(),
    perCluster: z.number(),
    spawnTime: z.number(),
    concurrency: z.number().optional(),
    maxMemory: z.number()
}).readonly();

export type EmotesConfiguration = z.infer<typeof EmotesConfiguration>;
export const EmotesConfiguration = z.object({
    beemovie: z.string(),
    online: z.string(),
    away: z.string(),
    busy: z.string(),
    offline: z.string()
}).readonly();

export type RolesConfiguration = z.infer<typeof RolesConfiguration>;
export const RolesConfiguration = z.object({
    updates: z.string(),
    staff: z.string(),
    support: z.string()
}).readonly();

export type UsersConfiguration = z.infer<typeof UsersConfiguration>;
export const UsersConfiguration = z.object({
    developers: z.string().array().readonly()
}).readonly();

export type ChannelsConfiguration = z.infer<typeof ChannelsConfiguration>;
export const ChannelsConfiguration = z.object({
    botlog: z.string(),
    taglog: z.string(),
    shardlog: z.string(),
    changelog: z.string(),
    joinlog: z.string(),
    autoresponse: z.string(),
    feedback: z.string(),
    suggestions: z.string(),
    bugreports: z.string(),
    tagreports: z.string()
}).readonly();

export type GuildsConfiguration = z.infer<typeof GuildsConfiguration>;
export const GuildsConfiguration = z.object({
    home: z.string()
}).readonly();

export type ImageWorkerConfiguration = z.infer<typeof ImageWorkerConfiguration>;
export const ImageWorkerConfiguration = z.object({
    perCluster: z.number(),
    spawnTime: z.number()
}).readonly();

export type ApiWorkerConfiguration = z.infer<typeof ApiWorkerConfiguration>;
export const ApiWorkerConfiguration = z.object({
    host: z.string(),
    port: z.number()
}).readonly();

export type WebsiteConfiguration = z.infer<typeof WebsiteConfiguration>;
export const WebsiteConfiguration = z.object({
    host: z.string(),
    secure: z.boolean(),
    port: z.number(),
    sessionExpiry: z.number(),
    sessionSecret: z.string(),
    clientId: z.string(),
    secret: z.string(),
    callback: z.string()
}).transform(x => ({
    ...x,
    url(path?: string) {
        path = path?.replace(/^[/\\]+/, '');
        const scheme = x.secure ? 'https' : 'http';
        const host = x.host;
        const port = x.port === 80 ? '' : `:${x.port}`;
        return `${scheme}://${host}${port}/${path ?? ''}`;
    }
})).readonly();

export type AirtableConfiguration = z.infer<typeof AirtableConfiguration>;
export const AirtableConfiguration = z.object({
    base: z.string(),
    key: z.string(),
    suggestions: z.string()
}).readonly();

export type SentryConfiguration = z.infer<typeof SentryConfiguration>;
export const SentryConfiguration = z.object({
    base: z.string(),
    sampleRate: z.number()
}).readonly();

export type ImageApiConfiguration = z.infer<typeof ImageApiConfiguration>;
export const ImageApiConfiguration = z.object({
    base: z.string(),
    token: z.string()
}).readonly();

export type GeneralConfiguration = z.infer<typeof GeneralConfiguration>;
export const GeneralConfiguration = z.object({
    carbontoken: z.string(),
    botlisttoken: z.string(),
    botlistorgtoken: z.string(),
    cleverbotApi: z.string(),
    shrinkwrapKey: z.string(),
    wolke: z.string(),
    mashape: z.string(),
    isProd: z.boolean().optional(),
    loglevel: z.string()
}).readonly();

export type PostgresConfiguration = z.infer<typeof PostgresConfiguration>;
export const PostgresConfiguration = z.object({
    host: z.string().optional(),
    user: z.string(),
    pass: z.string(),
    database: z.string(),
    port: z.number().optional(),
    sequelize: SequelizeConfiguration
});

export type CassandraConfiguration = z.infer<typeof CassandraConfiguration>;
export const CassandraConfiguration = z.object({
    contactPoints: z.string().array().readonly(),
    keyspace: z.string(),
    username: z.string(),
    password: z.string()
});

export type DiscordConfiguration = z.infer<typeof DiscordConfiguration>;
export const DiscordConfiguration = z.object({
    defaultPrefix: z.string(),
    token: z.string(),
    applicationId: z.string().optional(),
    shards: ClusterWorkerConfiguration,
    images: ImageWorkerConfiguration,
    guilds: GuildsConfiguration,
    channels: ChannelsConfiguration,
    users: UsersConfiguration,
    roles: RolesConfiguration,
    emotes: EmotesConfiguration
});

export type Configuration = z.infer<typeof Configuration>;
export const Configuration = z.object({
    cassandra: CassandraConfiguration,
    rethink: RethinkConfiguration,
    postgres: PostgresConfiguration,
    general: GeneralConfiguration,
    blargbotApi: ImageApiConfiguration,
    sentry: SentryConfiguration,
    airtable: AirtableConfiguration,
    website: WebsiteConfiguration,
    api: ApiWorkerConfiguration,
    discord: DiscordConfiguration,
    amqp: AmqpConfiguration
}).readonly();
