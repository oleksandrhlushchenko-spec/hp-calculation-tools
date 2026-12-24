declare module 'node:crypto' { export function createHash(a: string): { update(d: Uint8Array): { digest(e: string): string } } }
declare const process: { exit(code: number): never };
