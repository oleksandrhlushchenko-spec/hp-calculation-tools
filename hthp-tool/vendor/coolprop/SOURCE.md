# CoolProp WebAssembly build

- Source: CoolProp master, commit c12dea10cda30c689c6f7d1cca806680963e8222 (2026-12-08), version string 8.2.0dev.
  It already holds #3608 (WASM stack restored and C++ exceptions freed when they escape to JavaScript), so caught
  exceptions no longer corrupt the module (CoolProp issue #3630).
- Local changes:
  - `emscripten_phase.patch` binds `specify_phase`, `unspecify_phase` and `update_with_guesses`
    (T or T + molar density guess) on `AbstractState`;
  - `cmake_build_options.patch` makes the exception mode, the assertions and extra link flags of the JavaScript module
    cache variables (CP_EH, CP_ASSERT, CP_LINK_EXTRA, CP_GUARD; defaults as upstream);
  - `exception_guard_wasm_eh.js` is upstream's `wrappers/Javascript/exception_guard.js` for native WebAssembly
    exceptions: a C++ exception reaching JavaScript (a `WebAssembly.Exception`) becomes a JS `Error` with its message,
    is freed by `decrementExceptionRefcount`, and the stack pointer is restored.
- Build options (2026-12-19): native WebAssembly exceptions instead of the JavaScript emulation (no wasm→JS→wasm
  trampoline around every call that may throw), link at -O3 (wasm-opt), no assertions. The same results as the default
  build to 1e-5 in COP; mixtures 15–27 % faster, first fluid load 1.85 → 1.2 s, wasm 0.8 MB smaller. SIMD (-msimd128)
  was measured and left out: no gain on these calculations. Native exceptions need Chrome 95+, Firefox 100+, Safari 15.2+.
- Toolchain: emsdk 4.0.12 (as CoolProp CI).
  `cmake -B build -S . -DCMAKE_TOOLCHAIN_FILE=$EMSDK/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake -DCOOLPROP_JAVASCRIPT_MODULE=ON -DCMAKE_BUILD_TYPE=Release -DCPM_valijson_SOURCE=<valijson v1.0.6 checkout> -DCP_GUARD=<this folder>/exception_guard_wasm_eh.js -DCP_EH=-fwasm-exceptions -DCP_ASSERT=0 "-DCP_LINK_EXTRA=-O3 -sEXPORT_EXCEPTION_HANDLING_HELPERS=1"`
  then `cmake --build build --target coolprop -j`; files `build/coolprop.js`, `build/coolprop.wasm`.
- License: MIT (LICENSE in this folder).
