# CoolProp WebAssembly build

- Source: CoolProp master, commit c12dea10cda30c689c6f7d1cca806680963e8222 (2026-12-08), version string 8.2.0dev.
  It already holds #3608 (WASM stack restored and C++ exceptions freed when they escape to JavaScript), so caught
  exceptions no longer corrupt the module (CoolProp issue #3630).
- Local change: `emscripten_phase.patch` binds `specify_phase`, `unspecify_phase` and `update_with_guesses`
  (T or T + molar density guess) on `AbstractState`.
- Toolchain: emsdk 4.0.12 (as CoolProp CI).
  `cmake -B build -S . -DCMAKE_TOOLCHAIN_FILE=$EMSDK/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake -DCOOLPROP_JAVASCRIPT_MODULE=ON -DCMAKE_BUILD_TYPE=Release -DCPM_valijson_SOURCE=<valijson v1.0.6 checkout>`
  then `cmake --build build --target install -j`; files from `install_root/Javascript/`.
- License: MIT (LICENSE in this folder).
