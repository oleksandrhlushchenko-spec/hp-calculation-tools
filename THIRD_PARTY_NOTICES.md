# Third-party notices

The code in this repository is under the MIT licence (see LICENSE). The pages also contain or were built with the following third-party components.

| Component | Where | Licence |
|---|---|---|
| CoolProp 8.2.0 JavaScript/WebAssembly build (`hthp-tool`: with a small patch, see its `SOURCE.md`) | `hthp-tool/vendor/coolprop/`, `he-tool/vendor/coolprop/`, embedded in the built pages | MIT (below). The WebAssembly module also contains Eigen (MPL-2.0, source at https://gitlab.com/libeigen/eigen), {fmt}, nlohmann/json, IF97, miniz (MIT), msgpack-c and Boost headers (BSL-1.0), the Emscripten runtime (MIT / NCSA), musl libc (MIT), LLVM libc++ (Apache-2.0 WITH LLVM-exception); details in `he-tool/THIRD-PARTY-NOTICES.txt` |
| CoolProp (Python) | `co2-tool/tools/gen_tables.py` computes `co2-tool/src/data/tables.json` with it | MIT (below) |
| IBM Plex Sans (WOFF2 subsets) | `*/src/fonts/`, embedded in the pages | SIL Open Font License 1.1, `*/src/fonts/LICENSE-ibm-plex-sans.txt` |
| PDF Report Sans: a subset of Liberation Sans, renamed as an OFL Modified Version | `co2-tool/src/data/font.json`, `hthp-tool/src/data/font.json` (embedded into exported PDF files) | SIL Open Font License 1.1, `*/src/data/LICENSE-font.txt` |

Build tools only (not part of the pages): esbuild (MIT), TypeScript (Apache-2.0), @webgpu/types (BSD-3-Clause); Electron (MIT) and electron-builder (MIT) for the optional Windows build of the CO₂ tool.

Reference data used only in tests: published example results of python-hvac (T. Christiaens, MIT) and examples from NIST publications (public domain). Correlation coefficients were checked against NIST EVAP-COND, ht (C. Bell, MIT) and LaboThapPy (Apache-2.0); no code of these programs is included. The loss coefficients of the duct tool were checked against fluids (C. Bell, MIT); no code of it is included. No code of ACHP is used.

## CoolProp licence

```
MIT License

Copyright (c) 2012-2018 Ian H. Bell and other CoolProp developers

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
