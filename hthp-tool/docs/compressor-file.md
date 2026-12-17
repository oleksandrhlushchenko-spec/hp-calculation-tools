# Compressor models file / Файл моделей компресорів

The public HTHP Calculation tool ships no manufacturer compressor data (they may not be redistributed). Users can load
their own: group **Compressor** → *Model from the database* → *Load a compressor models file…*. The file is read in the
browser and is not sent anywhere; the models are kept in the browser's local storage until removed.

Публічна версія не містить даних виробників компресорів. Їх можна завантажити з власного файлу: група **Компресор** →
*Модель з бази* → *Завантажити файл моделей компресорів…*. Файл нікуди не надсилається; моделі зберігаються лише в цьому
браузері, доки їх не прибрати.

To make the file from a table of EN 12900 polynomials, use [compressor-files](../../compressor-files/) (a template
and a Python script that writes the files for both tools). / Зробити файл з таблиці поліномів EN 12900 допоможе
[compressor-files](../../compressor-files/): шаблон і скрипт Python, що пише файли для обох програм.

## Format

JSON, UTF-8. A made-up example: [compressor-file-example.json](compressor-file-example.json).

```jsonc
{
  "format": "hthp-tool-compressors",    // optional marker
  "version": 1,
  "src": { "co2:Maker": "where the data come from", "fr:Maker": "..." },   // optional, shown on the Compressor tab
  "list": [ /* models */ ]
}
```

A model is identified by kind + maker + name; loading a model with the same three replaces the loaded one.

| key | meaning |
|---|---|
| `m`, `mk`, `ser` | model name, maker, series |
| `ty` | `"fr"` freon (subcritical), `"co2s"` CO₂ subcritical, `"co2t"` CO₂ transcritical |
| `vol` | displacement at 50 Hz, m³/h |
| `rf` | rating fluid of the data (CoolProp name as used in the tool, e.g. `R744`, `R134a`, `R404A`) |
| `pmax`, `pm` | largest power at 50 Hz, W; `"mot"` motor input at the maximum running current, `"env"` largest power inside the limits |
| `env` | application limits: closed polygon `[[suction p, discharge p], ...]`, bar a, of the rating fluid |
| `f` | optional frequency range of a frequency converter `[min, max]`, Hz |
| `ph` | fitted characteristics, see below |

`ph` holds the volumetric efficiency λ and the isentropic efficiency η as functions of `L = ln(pd/ps)` and the dew
evaporating temperature `to`, °C:

- on the rating fluid: `λ = a0 + a1·L + a2·L² + a3·to + a4·to·L`, `η = e0 + e1·L + e2·L² + e3·to + e4·to·L`
  (`a`, `e`: 5 numbers each);
- on any other fluid: `λ = a0 + a1·L + a2·L²`, `η = e0 + e1·L + e2·L²` (`a1`, `e1`: 3 numbers each);
- `L`, `to`: `[min, max]` of the data the maps were fitted on (η is held at the ends of the L range).

Mass flow `m = ρ_suction · vol/3600 · λ · f/50`, power `P = m·(h2s − h_suction)/η`. The maps are fitted by least squares
to the manufacturer's EN 12900 mass-flow and power polynomials over the application limits on the rating fluid.

Models without a name, maker, kind, displacement, rating fluid, power, all `ph` maps or limits are skipped, and the
number skipped is shown.
