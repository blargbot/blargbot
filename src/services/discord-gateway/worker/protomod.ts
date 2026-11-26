import { LeakyBucket } from '@discordeno/utils';

const timeoutIds = new WeakMap<LeakyBucket, ReturnType<typeof setTimeout>>();
Object.defineProperty(LeakyBucket.prototype, 'timeoutId' satisfies keyof LeakyBucket, {
    get(this: LeakyBucket) {
        return timeoutIds.get(this);
    },
    set(this: LeakyBucket, value: ReturnType<typeof setTimeout> | undefined) {
        if (value === undefined) {
            timeoutIds.delete(this);
        } else {
            timeoutIds.set(this, value.unref());
        }
    }
});
