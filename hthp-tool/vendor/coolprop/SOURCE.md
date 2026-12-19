# CoolProp WebAssembly build

- Source: CoolProp master, commit c12dea10cda30c689c6f7d1cca806680963e8222 (2026-12-08), version string 8.2.0dev.
  It already holds #3608 (WASM stack restored and C++ exceptions freed when they escape to JavaScript), so caught
  exceptions no longer corrupt the module (CoolProp issue #3630).
- Local changes:
  - `emscripten_phase.patch` binds `specify_phase`, `unspecify_phase` and `update_with_guesses`
    (T or T + molar density guess) on `AbstractState`;
  - `pt_flash_trust_stable.patch` (2026-12-19, apply after `emscripten_phase.patch`) adds the configuration key
    `PT_FLASH_TRUST_STABLE_VERDICT` (default false, as upstream) and binds `set_config_as_json_string`. The blind
    (p, T) flash of a mixture, after its stability analysis has said "stable", still attempts a two-phase split seeded
    from Wilson K-factors whenever the ideal estimate brackets the state (within a few kelvin of a phase boundary);
    for a single-phase state the attempt fails and costs several times the analysis itself (91 % of the flash 0.2 K
    below a bubble point, callgrind). With the key a conclusive verdict is taken as it is (a non-conclusive one is
    cross-checked as before). Native check, the same states with the key and without it: 2079 states of 13 mixtures
    at 2-30 bar from 30 K outside to inside the dome: the same; 11,520 states over the top of the envelope (0.80-1.03
    of the cricondenbar): 36 differ, and by Gibbs energy the key is right in 29 (without it the failed attempt falls
    back to a liquid root 30-130 kJ/kg off) and wrong in 7 (a two-phase state within 1-5 % of the cricondenbar taken
    as single phase, 0.02-3.8 kJ/kg off). The tool sets the key at start (`setTrust` in src/core/cp.ts): 26 reference
    tasks 27.9 -> 14.5 s, every COP the same to 6 decimals;
  - `cmake_build_options.patch` makes the exception mode, the assertions and extra link flags of the JavaScript module
    cache variables (CP_EH, CP_ASSERT, CP_LINK_EXTRA, CP_GUARD; defaults as upstream);
  - `exception_guard_wasm_eh.js` is upstream's `wrappers/Javascript/exception_guard.js` for native WebAssembly
    exceptions: a C++ exception reaching JavaScript (a `WebAssembly.Exception`) becomes a JS `Error` with its message,
    is freed by `decrementExceptionRefcount`, and the stack pointer is restored.
- After a build is copied here, run `node tools/patch_loader.mjs`: the embind loader makes a new method caller
  (`new Function`) for every call of a JavaScript method from C++ and never frees it; `get_phase_envelope_data()` fills
  its arrays by `push`, which cost 2704 callers and about 2 MB of JavaScript heap for every mixture (9 → 180 MB over 90
  mixtures). The patch keeps one caller per signature (+0.001 MB per call, the call itself 9 → 5 ms, same data).
  `tools/build.mjs` refuses a loader without it.
- Build options (2026-12-19): native WebAssembly exceptions instead of the JavaScript emulation (no wasm→JS→wasm
  trampoline around every call that may throw), link at -O3 (wasm-opt), no assertions. The same results as the default
  build to 1e-5 in COP; mixtures 15–27 % faster, first fluid load 1.85 → 1.2 s, wasm 0.8 MB smaller. SIMD (-msimd128)
  was measured and left out: no gain on these calculations. Native exceptions need Chrome 95+, Firefox 100+, Safari 15.2+.
- Toolchain: emsdk 4.0.12 (as CoolProp CI).
  `cmake -B build -S . -DCMAKE_TOOLCHAIN_FILE=$EMSDK/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake -DCOOLPROP_JAVASCRIPT_MODULE=ON -DCMAKE_BUILD_TYPE=Release -DCPM_valijson_SOURCE=<valijson v1.0.6 checkout> -DCP_GUARD=<this folder>/exception_guard_wasm_eh.js -DCP_EH=-fwasm-exceptions -DCP_ASSERT=0 "-DCP_LINK_EXTRA=-O3 -sEXPORT_EXCEPTION_HANDLING_HELPERS=1"`
  then `cmake --build build --target coolprop -j`; files `build/coolprop.js`, `build/coolprop.wasm`.
- License: MIT (LICENSE in this folder).
