// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Options {

}

export async function init(options: Options): Promise<AsyncDisposable> {
    // eslint-disable-next-line no-empty-pattern
    const { } = options;

    await Promise.resolve();

    return {
        async [Symbol.asyncDispose]() {
            await Promise.resolve();
        }
    };
}
