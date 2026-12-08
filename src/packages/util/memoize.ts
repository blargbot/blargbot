export function memoize<Result>(impl: () => Result): () => Result {
    let success = null as null | boolean;
    let result: unknown;
    return function () {
        switch (success) {
            case true:
                return result as Result;
            case false:
                throw result;
            case null:
                try {
                    result = impl();
                    success = true;
                    return result as Result;
                } catch (error) {
                    result = error;
                    success = false;
                    throw error;
                }
        }
    };
}
