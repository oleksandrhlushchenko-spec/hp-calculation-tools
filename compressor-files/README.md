# Compressor models files: how to make your own / Файли моделей компресорів: як зробити власний

The public [CO₂ calculation tool](../co2-tool/) and [HTHP Calculation tool](../hthp-tool/) ship **no** manufacturer
compressor data: those data belong to the manufacturers and may not be redistributed. You can still calculate with
compressor models: fill a table with the data of the compressors you have the right to use, turn it into two files with
the script in this folder, and load the files into the tools. The files never leave your computer: the tools read them
in the browser and keep them in its local storage.

[Українською — нижче](#українською).

## 1. What you need

- **EN 12900 polynomials** of every compressor, for its refrigerant: mass flow (or cooling capacity) and power input,
  10 coefficients each, with their range of evaporating and condensing temperature (or discharge pressure). The
  selection software of most manufacturers shows them for a chosen model and refrigerant (look for "polynomial
  coefficients", "EN 12900" or "ASHRAE 10-coefficient"), some publish them in datasheets.
- **Rating conditions** of the polynomials: suction superheat (usually 10 K) or suction gas temperature (often 20 °C),
  and liquid subcooling (often 0 K) — they are given with the coefficients.
- **Application limits** (envelope) — the corner points of the limits chart from the datasheet or the program.
- **Displacement** at 50 Hz, m³/h (datasheet). Needed by the HTHP tool.
- Optional: motor maximum power, frequency range of a frequency converter, service valve connections.

Use only data you are allowed to use, and do not publish files made from manufacturers' data.

## 2. Fill the table

Start from [compressors-template.xlsx](compressors-template.xlsx) (or the CSV files in [example/](example/)). It
holds two **made-up** compressors to show the layout. Three sheets:

### `models` — one row per compressor

| column | |
|---|---|
| `maker`, `model`, `series` | names; `model` must be unique in the table |
| `kind` | `T` transcritical (CO₂ medium temperature / high stage), `S` subcritical |
| `refrigerant` | rating refrigerant of the polynomials, CoolProp name: `R744`, `R134a`, `R404A`, `R290`, `R1234ze(E)` … |
| `displacement_m3h` | at 50 Hz |
| `rating_superheat_K` **or** `rating_suction_gas_C` | rating suction state (empty both: 10 K superheat) |
| `rating_subcooling_K` | only for a capacity polynomial (`Q_W`); default 0 |
| `motor_max_power_kW` | optional: motor input at the maximum running current; otherwise the largest power inside the limits |
| `f_min_Hz`, `f_max_Hz` | optional: frequency converter range |
| `suction_connection`, `suction_od_mm`, `discharge_connection`, `discharge_od_mm` | optional (CO₂ tool piping tab) |
| `limits_label` | optional: a label shown with the limits chart (e.g. a motor version) |
| `source` | optional: where the data come from (first non-empty row of each maker is used) |

### `polynomials` — one row per quantity

| column | |
|---|---|
| `model` | as on `models` |
| `x` | `tc` — the second variable is the condensing (dew) temperature, °C; `pd` — the discharge pressure, bar **absolute** (transcritical CO₂) |
| `quantity` | `m_kg_h` mass flow, kg/h; `Q_W` cooling capacity, W (only with `x = tc`); `P_W` power input, W |
| `to_min`, `to_max`, `x_min`, `x_max` | range of the data (same for all rows of one model and `x`) |
| `c1` … `c10` | coefficients |

The polynomial, with `to` the evaporating (dew) temperature in °C:

`y = c1 + c2·to + c3·x + c4·to² + c5·to·x + c6·x² + c7·to³ + c8·x·to² + c9·to·x² + c10·x³`

This is the EN 12900 order. Some programs list the coefficients in another order or in other units (°F, bar gauge,
kW): **check one point** — put `to` and `x` of a rating point into the formula and compare with the program.

A CO₂ compressor can have one polynomial for both modes (`x = pd` only), or a subcritical (`x = tc`) and a
transcritical (`x = pd`) one; the tools switch between them at the critical pressure.

### `envelope` — the corner points of the application limits, in order around the chart

| column | |
|---|---|
| `model` | as on `models` |
| `x_axis`, `y_axis` | `to` / `tc` (temperatures, °C), `to` / `pd` (°C, bar a) or `ps` / `pd` (suction and discharge pressure, bar a) |
| `x`, `y` | one point per row |

## 3. Run the script

You need Python 3.9 or newer, then once: `pip install numpy CoolProp openpyxl`

```
python make_compressor_files.py my_compressors.xlsx -o out
```

(or a folder with `models.csv`, `polynomials.csv`, `envelope.csv`; CSV with `,` or `;`, decimal point or comma). It
writes

- `out/co2-tool-compressors.json` — the R744 compressors rated at 10 K superheat, for the CO₂ calculation tool;
- `out/hthp-tool-compressors.json` — every compressor with a displacement, for the HTHP Calculation tool. For each one
  the script fits volumetric and isentropic efficiency maps to the polynomials over the application limits
  (properties from CoolProp), so the model can run on another refrigerant; it prints the largest mean fit errors.

A model with missing or inconsistent data is skipped with a message that names the row. A few seconds per compressor.

## 4. Load the files

- CO₂ calculation tool: tab **Settings** → *Load a compressor models file…*
- HTHP Calculation tool: group **Compressor** → *Model from the database* → *Load a compressor models file…*

Formats of the files: [CO₂ tool](../co2-tool/docs/compressor-file.md), [HTHP tool](../hthp-tool/docs/compressor-file.md).
The CO₂ tool's "physical model" option needs fitted data the script does not make: with these files it uses the
polynomials.

---

## Українською

Публічні версії [CO₂ calculation tool](../co2-tool/) і [HTHP Calculation tool](../hthp-tool/) **не містять** даних
виробників компресорів: ці дані належать виробникам, і поширювати їх не можна. Рахувати за моделями компресорів усе одно
можна: заповніть таблицю даними компресорів, якими маєте право користуватися, перетворіть її скриптом з цієї теки на два
файли і завантажте їх у програми. Файли не покидають ваш комп’ютер: програми читають їх у браузері й зберігають лише в
ньому.

1. **Дані.** Поліноми EN 12900 кожного компресора для його холодоагенту: масова витрата (або холодопродуктивність) і
   споживана потужність, по 10 коефіцієнтів, з діапазоном температур кипіння й конденсації (або тиску нагнітання). Їх
   показують програми підбору більшості виробників для вибраної моделі й холодоагенту («polynomial coefficients»,
   «EN 12900»), деякі — у технічних даних. Також: умови, за яких задано поліноми (перегрів, зазвичай 10 K, або
   температура газу на всмоктуванні, часто 20 °C; переохолодження), кутові точки області застосування з діаграми,
   робочий об’єм при 50 Гц. Користуйтеся лише даними, на які маєте право, і не публікуйте файли з даних виробників.
2. **Таблиця.** Почніть із [compressors-template.xlsx](compressors-template.xlsx): у ньому два **вигадані** компресори.
   Аркуші `models` (рядок на компресор), `polynomials` (рядок на величину: `m_kg_h`, `Q_W` або `P_W`; `x = tc` —
   температура конденсації, °C, або `x = pd` — тиск нагнітання, бар абс.) і `envelope` (кутові точки області по черзі).
   Стовпці описано вище англійською. Порядок коефіцієнтів — EN 12900:
   `y = c1 + c2·to + c3·x + c4·to² + c5·to·x + c6·x² + c7·to³ + c8·x·to² + c9·to·x² + c10·x³`.
   Деякі програми мають інший порядок або інші одиниці (°F, бар надл., кВт) — **перевірте одну точку** за формулою.
3. **Скрипт.** Python 3.9+, один раз `pip install numpy CoolProp openpyxl`, далі
   `python make_compressor_files.py my_compressors.xlsx -o out`. Він пише `co2-tool-compressors.json` (компресори R744
   з даними при перегріві 10 K) і `hthp-tool-compressors.json` (усі з робочим об’ємом; для кожного підбирає карти
   коефіцієнта подачі й ізоентропного ККД, щоб модель працювала й на іншому холодоагенті). Рядки з помилками
   пропускаються з повідомленням, де саме помилка.
4. **Завантаження.** CO₂ calculation tool: вкладка «Налаштування» → «Завантажити файл моделей компресорів…». HTHP
   Calculation tool: група «Компресор» → «Модель з бази» → «Завантажити файл моделей компресорів…».
