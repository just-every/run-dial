/** The machine code of an unexpected failure, or of what caused it. Never its message, which can quote private data. */
export function failureCode(error) {
 for (let cause = error, depth = 0; cause && depth < 5; cause = cause.cause, depth++) if (/^[A-Z][A-Z0-9_]{2,60}$/.test(cause.code)) return cause.code;
 return 'native_error';
}
/** How a child that printed no receipt ended: the signal that stopped it, or its exit code. */
export const ending = ({ code, signal }) => signal ? `signal_${signal}` : `exit_${code}`;
