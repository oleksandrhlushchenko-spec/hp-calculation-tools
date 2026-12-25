# CFD Calculation tool

Розрахунок тривимірної течії повітря в пленумах і каналах прямо в браузері, на відеокарті (WebGPU). Одна HTML-сторінка, без встановлення. Показує, як витрата ділиться між патрубками, де потік відривається від стінок і що змінює перфорований лист.

Three-dimensional air flow in plenums and ducts, computed in the browser on the graphics card (WebGPU). A single HTML page, nothing to install. It shows how the flow splits between the pipes, where it separates from the walls and what a perforated sheet changes.

- **Plenum**: fan windows with their shares of the flow, a widening body, up to 12 round pipes, a perforated sheet (by free area or by K).
- **Duct**: rectangular or round, with a transition, a sideways shift, a skewed inlet and a sheet.
- **Check**: sudden expansion 1:2 against Borda-Carnot, to see the accuracy on your own card.
- Field maps with moving particles, a 3D view, pressure and unevenness along the flow, comparison of up to 20 runs, CSV, PNG and JSON files.

## What it needs

A browser with WebGPU (Chrome or Edge on Windows and macOS, Safari 26, recent Firefox) and any graphics card with enough memory: 188 bytes per cell, so 4 million cells take 0.75 GB. Without WebGPU the page computes on one processor core, hundreds of times slower.

On a Windows laptop with two graphics cards the browser may take the integrated one. The page shows which card it uses; to change it: Windows Settings → System → Display → Graphics → add the browser → High performance, then restart the browser.

## How far to trust it

The solver is the one of [lbm-gpu](../lbm-gpu/) (Python, NVIDIA Warp), rewritten as WebGPU shaders, and its limits are the same: flow in single pipes within 6 % of OpenFOAM with an even inlet and within 8 % with a skewed one, on two plenums; **pressure loss 40-60 % too high** in the sudden-expansion check, so do not select a fan by it; conclusions need a fine grid (3-4 mm for pipes of 160-200 mm); nothing has been compared with measurements on a real unit.

## Build and tests

```
npm ci
npm test         # geometry and processor solver against the Python version
npm run build    # -> dist/index.html
```

| Path | What it is |
|---|---|
| `src/core/gpu.ts` | WebGPU solver: writes the shader for the size of the domain |
| `src/core/cpu.ts` | The same scheme on the processor: fallback and tests |
| `src/core/geom.ts` | Inputs → cells, inlet velocities, scales |
| `src/core/post.ts` | Flow per outlet, losses, unevenness |
| `tests/ref_lbm.py` | Writes `tests/ref.json` with the Python solver |

`npm test` runs without a graphics card, so the shaders themselves are not covered by it. After a change in `gpu.ts` run the check case in the browser once on the graphics card and once on the processor (Solver → Compute on); the loss must agree.
