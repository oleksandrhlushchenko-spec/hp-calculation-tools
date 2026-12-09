// The two Node.js names the tests use, so that `npm run typecheck` needs no extra package.
declare module 'node:fs' { export function readFileSync(path: string, encoding: string): string; export function readFileSync(path: string): Uint8Array; }
declare const process: { exit(code: number): never; cwd(): string; env: Record<string, string | undefined>; argv: string[] };
