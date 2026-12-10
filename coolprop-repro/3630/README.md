# Reproducer for CoolProp issue #3630 (follow-up)

CoolProp 8.1.0, official JavaScript/WASM build: after a long sequence of mixture calculations on one module, with some
exceptions thrown and caught along the way, a new and valid state fails with `RuntimeError: memory access out of bounds`.
A fixed Propane PT probe still returns the right value. The same state on a fresh module is fine.

- `calls.jsonl.gz`: 86 389 calls to CoolProp, recorded from a refrigerant screening (Propane with Propylene, n-Butane,
  IsoButane and n-Pentane) and reduced to 11 steps; 52 of the calls throw. One JSON array per line:
  `["F", id, backend, fluids, threw]` (factory), `[id, method, args, threw]` (AbstractState call; `{"e": n}` is an
  `input_pairs` value), `["#", step, ids, mass fractions]` (start of a step).
- `replay.mjs`: replays them on one module, catching every exception, then replays the last step on a fresh module.

Run with Node.js 22, with `coolprop.js` and `coolprop.wasm` of CoolProp 8.1.0 (SourceForge, `Javascript/`) in this folder:

```
node replay.mjs calls.jsonl.gz
```

Expected output (last lines):

```
step 46 (R290/R601 0.8/0.2): calls so far 86384, caught exceptions 52, propane probe 633496.262383919
  call 86387: [30,"T_critical",[],1] -> memory access out of bounds
  call 86389: [30,"update",[{"e":17},100000,300],1] -> memory access out of bounds
end: calls 86389, caught exceptions 54, propane probe 633496.262383919
fresh module, same last step: no memory errors, T_critical = 391.456 K
```
