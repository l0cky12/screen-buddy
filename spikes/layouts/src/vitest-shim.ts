/** Stands in for vitest so packages/workspace/src/testing.ts loads in a browser. Never called. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = (...args: any[]) => any;
export const describe: Any = () => {};
export const it: Any = () => {};
export const expect: Any = () => ({});
