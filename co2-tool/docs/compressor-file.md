# Compressor models file / Файл моделей компресорів

The public CO₂ calculation tool ships no manufacturer compressor data (they may not be redistributed). Users can load
their own data on the **Settings** tab: *Load a compressor models file…*. The file is read in the browser and is not
sent anywhere; the loaded models are kept in the browser's local storage until removed with × or *Remove all loaded*.

Публічна версія не містить даних виробників компресорів. Їх можна завантажити з власного файлу на вкладці
**Налаштування** → *Завантажити файл моделей компресорів…*. Файл нікуди не надсилається; дані зберігаються лише в цьому
браузері, доки їх не прибрати.

To make the file from a table of EN 12900 polynomials, use [compressor-files](../../compressor-files/) (a template
and a Python script that writes the files for both tools). / Зробити файл з таблиці поліномів EN 12900 допоможе
[compressor-files](../../compressor-files/): шаблон і скрипт Python, що пише файли для обох програм.

## Format

JSON, UTF-8. A made-up example: [compressor-file-example.json](compressor-file-example.json).

```jsonc
{
  "format": "co2-tool-compressors",   // optional marker
  "version": 1,
  "sources": [                         // one entry per manufacturer / data set
    {
      "id": "maker",                   // a-z, 0-9, - and _; a later file with the same id replaces it
      "name": ["Назва", "Name"],       // or one string
      "desc": ["опис", "description"], // optional, or one string
      "src": "where the data come from", // optional, shown under the name and in reports
      "list": [ /* models, see below */ ]
    }
  ]
}
```

A file with a single source may also be written as `{ "src": "...", "list": [...] }`; its id is then the file name.

### Model

| key | meaning |
|---|---|
| `m` | model name (unique among all loaded models: a second model with a taken name is skipped) |
| `k` | `"T"` transcritical (MT / HP stages), `"S"` subcritical (LT stages) |
| `ser` | series, used by the series filters of the automatic selection |
| `U` | one EN 12900 polynomial for both modes, x = discharge pressure, bar a |
| `t` | transcritical polynomial, x = discharge pressure, bar a (with `S`: blended between 70 and 77.5 bar) |
| `S` | subcritical polynomial, x = dew condensing temperature, °C |
| `env` | application limits: `ax` = `"p"` (x: suction pressure, y: discharge pressure, bar a), `"t"` (to, tc, °C) or `"tp"` (to, °C; discharge pressure, bar a); `poly` = closed polygon `[[x, y], ...]`; `mot` optional motor label |
| `vol` | optional displacement at 50 Hz, m³/h (needed by the physical model) |
| `ph` | optional physical model `{ a: [5], b: [7], L: [2], to: [2] }` (see `physAt` in `src/core/comp.ts`) |
| `cn` | optional service valves `["suction label", OD mm, "discharge label", OD mm]` for the piping tab |

A polynomial is `{ "to": [min, max], "x": [min, max], "m": [10], "P": [10] }`: mass flow in kg/h and power in W at
10 K suction superheat and 50 Hz, as functions of the dew evaporating temperature `to`, °C, and `x`:

`c0 + c1·to + c2·x + c3·to² + c4·to·x + c5·x² + c6·to³ + c7·x·to² + c8·to·x² + c9·x³`

`to` and `x` ranges are the range of the data (outside them the point is marked as extrapolated). Models without a
name, kind, a valid polynomial for their mode or application limits are skipped, and the number skipped is shown.
