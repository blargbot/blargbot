declare class Brainfuck {
    constructor(options?: Brainfuck.Options);
    public execute(code: string, input: string): Brainfuck.Result;
}

declare namespace Brainfuck {
    interface Options {
        readonly maxSteps?: number;
    }

    interface Result {
        readonly output: string;
        readonly memory: Memory;
        readonly steps: number;
        readonly time: number;
    }

    interface Memory {
        current: number;
        readonly base: number;
        readonly pointer: number;
        readonly list: readonly number[];
        readonly currentChar: string;
        incrementPointer(value?: number): void;
        decrementPointer(value?: number): void;
        increment(): void;
        decrement(): void;
    }

    interface BrainfuckError extends Error {
        readonly name: 'BrainfuckError';
        readonly result: Result;
    }
}

export = Brainfuck