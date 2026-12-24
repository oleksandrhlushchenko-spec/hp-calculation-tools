# HP Calculation tools

Відкриті калькулятори для холодильної техніки, теплових насосів і вентиляції. Три з них побудовані на [CoolProp](https://coolprop.org), четвертий рахує течію повітря на відеокарті, п'ятий — мережі повітроводів. Кожен — одна HTML-сторінка, що працює в браузері без встановлення й без сервера (на комп'ютері й телефоні). Інтерфейс українською та англійською.

Open calculators for refrigeration, heat-pump and ventilation engineering. Three are built on [CoolProp](https://coolprop.org), the fourth computes air flow on the graphics card, the fifth calculates air duct networks. Each is a single HTML page that runs in the browser with no installation and no server (desktop and phone). Interface in Ukrainian and English.

| Calculator | What it does | Open |
|---|---|---|
| [CO₂ calculation tool](co2-tool/) | Transcritical CO₂ (R744) refrigeration plants: single-stage, booster, parallel compressor, gas coolers, IHX, exergy, piping, winter mode | [online](https://oleksandrhlushchenko-spec.github.io/hp-calculation-tools/co2/) |
| [HTHP Calculation tool](hthp-tool/) | High-temperature heat-pump cycles: IHX, economizer, cascade, chains of heat pumps, pure fluids and mixtures, refrigerant search; water, air or steam as source and sink | [online](https://oleksandrhlushchenko-spec.github.io/hp-calculation-tools/hthp/) |
| [HE Calculation tool](he-tool/) | Heat exchangers: finned-tube air coils (tube by tube, dry and wet), brazed plate and shell-and-tube; evaporators, condensers, gas coolers, liquid coolers; blends, own mixtures, brines | [online](https://oleksandrhlushchenko-spec.github.io/hp-calculation-tools/he/) |
| [CFD Calculation tool](cfd-tool/) | Air flow in plenums and ducts on the graphics card (WebGPU, lattice Boltzmann): flow per pipe, separation, perforated sheets, field maps and 3D view | not published yet, build it from source |
| [Duct Calculation tool](duct-tool/) | Air duct networks: draw the route in 3D, sizes, friction and local losses, balancing with dampers, fan curve and real flows, leakage, heat, bill of quantities; Excel, DXF, PDF | not published yet, build it from source |

Each page can also be downloaded from the site and opened offline (File → Save page as…).

Also here: [LBM GPU](lbm-gpu/), the Python scripts for NVIDIA cards from which the solver of the CFD tool was ported.

Також тут: [LBM GPU](lbm-gpu/), скрипти Python для відеокарт NVIDIA, з яких перенесено розв'язувач CFD tool.

## Build

Node.js 20 or newer:

```
cd co2-tool        # or hthp-tool, he-tool, cfd-tool, duct-tool
npm ci
npm test
npm run build      # -> dist/index.html
```

`.github/workflows/pages.yml` tests and builds all the pages and publishes the CO₂, HTHP and HE ones on GitHub Pages together with `site/index.html`. The CFD and duct pages are not published yet.

## Compressor models / Моделі компресорів

The public versions give the compressor by its isentropic efficiency. Manufacturers' compressor models (EN 12900 polynomials from their selection software) are **not** included: their data may not be redistributed. Both the CO₂ and the HTHP tool can load your own compressor models file; it stays in your browser. How to make one from the EN 12900 polynomials of your compressors: [compressor-files](compressor-files/).

Публічні версії задають компресор ізоентропним ККД. Моделі компресорів виробників (поліноми EN 12900 з їхніх програм підбору) **не** входять: їхні дані не можна поширювати. Обидві програми, CO₂ і HTHP, можуть завантажити власний файл моделей компресорів; він лишається у вашому браузері. Як зробити його з поліномів EN 12900 ваших компресорів: [compressor-files](compressor-files/).

## Licence

MIT, see [LICENSE](LICENSE). Bundled third-party software and fonts: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

If you use the results in a publication, please also cite CoolProp:

> Bell, I. H., Wronski, J., Quoilin, S., Lemort, V. (2014). Pure and Pseudo-pure Fluid Thermophysical Property Evaluation and the Open-Source Thermophysical Property Library CoolProp. *Industrial & Engineering Chemistry Research*, 53(6), 2498–2508. https://doi.org/10.1021/ie4033999

## Disclaimer

The calculators are engineering tools for preliminary design and teaching. Check the results before using them for equipment selection or safety decisions. The software is provided "as is", without warranty (see the licence).
