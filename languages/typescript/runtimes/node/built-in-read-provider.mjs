// The built-in read step (declared-read port rule D14): a scheduler provider
// that sends its input, a declared-read-request.v1, to builtInRead. It is bound
// only while a graph runs as the declared-read port's provider; anywhere else it
// refuses.
export function createBuiltInReadProvider(host = {}) {
  return async input => {
    if (typeof host.builtInRead !== 'function') throw new Error('BUILT_IN_READ_NOT_BOUND');
    if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('DECLARED_READ_REQUEST_INVALID');
    return { outcomeValue: await host.builtInRead(structuredClone(input)) };
  };
}
