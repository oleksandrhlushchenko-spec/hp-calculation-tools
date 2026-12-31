# CoolProp WebAssembly build

- Source: CoolProp v8.2.0, commit e965eb08983991dc7c35515c43b9b594508bffec (2026-12-30). It already holds what the earlier
  build (master of 2026-12-08) patched or worked around: `specify_phase` / `unspecify_phase` on `AbstractState` (#3632),
  the WASM stack restored and C++ exceptions freed when they escape to JavaScript (#3608, issue #3630), and a phase
  envelope without repeated points (#3623), which had left dew states of mixtures without a solution.
- Local changes:
  - `coolprop-8.2.0.patch`, one patch for the release:
    - configuration key `PT_FLASH_TRUST_STABLE_VERDICT` (default false, as upstream; proposed upstream in #3662) and the
      binding of `set_config_as_json_string`. The blind (p, T) flash of a mixture, after its stability analysis has said
      "stable", still attempts a two-phase split seeded from Wilson K-factors whenever the ideal estimate brackets the
      state (within a few kelvin of a phase boundary); for a single-phase state the attempt fails and costs several times
      the analysis itself. With the key a conclusive verdict is taken as it is (a non-conclusive one is cross-checked as
      before). Native check on 11 mixtures, both runs without a phase envelope on the state: 8160 states from 2 bar to
      0.75 of the cricondenbar: the same; 8448 states at 0.80-1.03 of it: 3 differ, by at most 0.5 kJ/kg, all at 0.99 of
      the top (there the default is right). The tool sets the key at start (`setTrust` in src/core/cp.ts): 26 reference
      tasks 27.1 -> 15.3 s, the same COP;
    - bindings of `update_with_guesses` (T, or T + molar density), not used by the tool;
    - the exception mode, the assertions, extra link flags and the guard file of the module as cache variables (CP_EH,
      CP_ASSERT, CP_LINK_EXTRA, CP_GUARD; the last one must be given, see the build command);
  - `exception_guard_wasm_eh.js` is upstream's `wrappers/Javascript/exception_guard.js` for native WebAssembly
    exceptions: a C++ exception reaching JavaScript (a `WebAssembly.Exception`) becomes a JS `Error` with its message,
    is freed by `decrementExceptionRefcount`, and the stack pointer is restored.
- After a build is copied here, run `node tools/patch_loader.mjs`: the embind loader makes a new method caller
  (`new Function`) for every call of a JavaScript method from C++ and never frees it; `get_phase_envelope_data()` fills
  its arrays by `push`, which cost 2704 callers and about 2 MB of JavaScript heap for every mixture (9 → 180 MB over 90
  mixtures). The patch keeps one caller per signature (+0.001 MB per call, the call itself 9 → 5 ms, same data).
  `tools/build.mjs` refuses a loader without it.
- Build options: native WebAssembly exceptions instead of the JavaScript emulation (no wasm→JS→wasm
  trampoline around every call that may throw), link at -O3 (wasm-opt), no assertions. The same results as the default
  build to 1e-5 in COP; mixtures 15–27 % faster, first fluid load 1.85 → 1.2 s, wasm 0.8 MB smaller. SIMD (-msimd128)
  was measured and left out: no gain on these calculations. Native exceptions need Chrome 95+, Firefox 100+, Safari 15.2+.
- Toolchain: emsdk 4.0.12 (as CoolProp CI).
  `cmake -B build -S . -DCMAKE_TOOLCHAIN_FILE=$EMSDK/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake -DCOOLPROP_JAVASCRIPT_MODULE=ON -DCMAKE_BUILD_TYPE=Release -DCPM_valijson_SOURCE=<valijson v1.0.6 checkout> -DCP_GUARD=<this folder>/exception_guard_wasm_eh.js -DCP_EH=-fwasm-exceptions -DCP_ASSERT=0 "-DCP_LINK_EXTRA=-O3 -sEXPORT_EXCEPTION_HANDLING_HELPERS=1"`
  then `cmake --build build --target coolprop -j`; files `build/coolprop.js`, `build/coolprop.wasm`.
- License: MIT (LICENSE in this folder).
