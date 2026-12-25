# LBM GPU: повітря в пленумах і повітроводах / air flow in plenums and ducts

Розв'язувач тривимірної течії повітря методом ґраткових рівнянь Больцмана (LBM, D3Q19, модель Смагоринського) на відеокарті NVIDIA через [Warp](https://github.com/NVIDIA/warp). Рахує, як потік ділиться між патрубками, де він відривається від стінок і що змінює перфорований лист. Це скрипти Python; той самий розв'язувач як сторінка в браузері: [CFD Calculation tool](../cfd-tool/).

A 3D air-flow solver (lattice Boltzmann, D3Q19, Smagorinsky LES) for NVIDIA GPUs, written with [Warp](https://github.com/NVIDIA/warp). It shows how the flow splits between the pipes of a plenum, where it separates and what a perforated sheet changes. These are Python scripts; the same solver as a browser page is the [CFD Calculation tool](../cfd-tool/).

## Run / Запуск

```
pip install -r requirements.txt
python example_plenum.py 4 4        # cell 4 mm, sheet K = 4
python example_plenum.py 4 0        # the same without the sheet
python check_expansion.py           # check against Borda-Carnot
```

Without an NVIDIA GPU everything runs on one CPU core, several hundred times slower: take 20 mm cells there. An RTX 3060 Laptop (6 GB) does about 2000-2300 million cell updates per second. Memory is about 170 bytes per cell plus 16 for averaging.

| File | What it is |
|---|---|
| `lbm.py` | The solver: class `LBM(mask, ui, nu, Cs, K, layers, device, per)`, `.run(steps, ramp, avg)`, `.field(mean)`; the `move` kernel carries particles for animations |
| `example_plenum.py` | Plenum with invented dimensions: two fan windows, five round pipes, perforated sheet |
| `check_expansion.py` | Sudden expansion 1:2, compared with theory |

## Own geometry / Своя геометрія

`mask` is an array `(x, y, z)`: 0 = air, 1 = solid, 2 = perforated sheet. Air enters at `x = 0` with the velocities `ui` and leaves at the last `x` plane. Velocities are in lattice units: 0.05 at the inlet is a good start, keep the maximum below about 0.2. Real pressure = lattice pressure × 1.2 × (real velocity / lattice velocity)².

`K` is the loss coefficient of the whole sheet; `layers` must equal its thickness in cells.

## How far to trust it / Наскільки вірити

- **Flow per pipe:** on two plenums, with four and six pipes, single pipes differed from OpenFOAM (simpleFoam, k-omega SST) by up to 6 % with an even inlet and up to 8 % with a skewed one (3-5 mm cells).
- **Pressure: do not use it for selection.** In the sudden-expansion check the loss is 0.34-0.39 against 0.25 in theory; OpenFOAM gives 0.24.
- **Grid matters.** A plenum that looked balanced on 12 mm cells was not balanced on 4 mm. Repeat every result on a finer grid, 3-4 mm for pipes of 160-200 mm.
- The run can diverge into NaN, for example with strongly uneven inlet flow and a sheet. Lower the inlet velocity or raise `nu`.
- The inlet velocities are fixed, so the solver does not show how a real fan reacts to resistance.
- Walls have no wall function, all pipes end at the same pressure, and nothing here has been compared with measurements on a real unit.

- **Витрата по патрубках:** розбіжність з OpenFOAM по окремих патрубках до 6 % за рівного входу і до 8 % за перекошеного (два пленуми, на чотири й на шість патрубків, комірка 3-5 мм).
- **Тиск для підбору не брати:** на перевірці з раптовим розширенням втрати завищені на 40-60 %.
- **Сітка вирішує:** на 12 мм пленум здавався рівним, на 4 мм уже ні. Перевіряйте на дрібнішій сітці.
- З вимірами на реальному блоці не порівнювали.

Licence: MIT, as the whole repository. Warp (Apache-2.0) and NumPy (BSD-3-Clause) are installed by pip and not included here.
