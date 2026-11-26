export function blockSignal<T extends NodeJS.Signals>(...signals: [T, ...T[]]): Disposable {
    const noOp = (): void => { };
    for (const signal of signals)
        process.on(signal, noOp);
    return {
        [Symbol.dispose]() {
            for (const signal of signals)
                process.off(signal, noOp);
        }
    };
}
