# HE Calculation tool

Розрахунок теплообмінників в одній HTML-сторінці: оребрені повітряні (труба за трубою), паяні пластинчасті та кожухотрубні. Властивості рідин рахує [CoolProp](https://coolprop.org) (JavaScript/WebAssembly) у браузері, зокрема готові суміші холодоагентів, власні суміші й розсоли.

> **EN.** Heat-exchanger rating in a single HTML page: finned-tube air coils (tube by tube), brazed plate and shell-and-tube heat exchangers; fluid properties by CoolProp (JavaScript/WebAssembly) in the browser, including refrigerant blends, user mixtures and brines. Interface in Ukrainian and English.

## Можливості

- **Повітряні:** випарник, конденсатор, газоохолоджувач, рідинний охолоджувач; ребра плоскі, хвилясті, жалюзійні, просічні; трубки від 5 мм (див. нижче), гладкі або з внутрішнім оребренням; суха й волога поверхня (Braun, Klein, Mitchell); контури, протитік або прямоток.
- **Пластинчасті паяні:** випарник, конденсатор, газоохолоджувач, рідина/рідина (Martin/VDI, Amalfi 2016, Yan 1999, Longo 2015).
- **Кожухотрубні:** DX-випарник, конденсатор (газ у міжтрубному просторі або в трубах), газоохолоджувач, рідина/рідина; гладкі труби й труби з мікроребрами або накатаними ребрами (Bell–Delaware, NIST TN 2224, NISTIR 6095 і 6333, Nusselt–Kern, Beatty–Katz).
- **Робочі речовини:** чисті холодоагенти, 23 готові суміші, власні суміші до 3 компонентів, вода, гліколі, розсоли CoolProp INCOMP.
- Цілі: перегрів, переохолодження, температура на виході або витрата.

Код написано заново за першоджерелами (список — у вкладці «Метод» сторінки). Коефіцієнти звірено з NIST EVAP-COND, python-hvac (MIT) і ht (MIT); код цих програм не включено. Сторонні компоненти сторінки: [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

## Трубки 5 мм / 5 mm tubes

Кореляції Wang отримано на трубах з Dc від 6,9 мм. Для тонших труб програма бере інші, якщо геометрія в їхньому діапазоні; вибір можна зробити й вручну. Поза діапазоном сторінка попереджає.

| Що | Кореляція | Діапазон | Дані |
| --- | --- | --- | --- |
| Жалюзі, j і f | [Nasuta 2017](https://doi.org/10.13016/M2VD6P548) (Univ. of Maryland) | Do 3–5 мм, Pl/Do 2–4, Pt/Pl 1–2, 1–6 рядів, крок ребер 0,64–1,81 мм, фронт 0,75–5 м/с, Lp 0,8–1,8 мм, 2–8 жалюзі на ряд | CFD + випробування 16 сухих ТО Ø5 мм (жалюзі й просічка разом) |
| Просічне ребро, j і f | те саме джерело | ті самі розміри; 2–6 просічок на ряд, висота 0,3–0,7 просвіту | те саме |
| Хвиля (ялинка), Nu і Cf | [Bacellar 2016](https://drum.lib.umd.edu/handle/1903/19066) (Univ. of Maryland) | Do 2–5 мм, Pt/Do і Pl/Do 1,25–4, 2–10 рядів, крок ребер 0,5–2,5 мм, ребро 0,05–0,1 мм, фронт 0,5–7 м/с | лише CFD |
| Кипіння, мікроребра | [NIST TN 2224](https://doi.org/10.6028/NIST.TN.2224) | діаметр 2,1–12 мм, 40–82 ребра 0,10–0,26 мм, G 48–859 кг/(м²·с), p/pкр 0,04–0,69 | виміри, серед них R410A і R32 |
| Конденсація, мікроребра | Cavallini та ін. 2009, Int. J. Refrig. 32:162–174, за [дисертацією Donno](https://thesis.unipd.it/handle/20.500.12608/30763) | G 75–600, e/D < 0,04, 40–70 ребер, спіраль 6–30° | виміри; на трубці 5 мм з R515B занижує α в середньому на 16–28 % |
| Δp двофазний, мікроребра | Diani та ін. 2014, Int. J. Refrig. 47:105–119, за тією ж дисертацією | G 200–600 | R1234ze(E) у трубці 3,4 мм; на трубці 5 мм збіг до 11 % |

Чого немає: гладке ребро на трубках 5 мм з кроком Pt понад 3·Do (рахує Wang 2000 з попередженням) і кореляції для вологої поверхні на таких трубках (береться суха поверхня й ентальпійний метод). Δp хвилястого ребра за надрукованою формулою для 2–4 рядів на 7–22 % вищий за таблиці автора.

> **EN.** The Wang correlations come from tubes with Dc from 6.9 mm. For smaller tubes the tool takes others when the geometry is inside their range; the choice can also be made by hand, and the page warns outside the range. Louver and slit fins: Nasuta 2017 (Do 3–5 mm, Pl/Do 2–4, Pt/Pl 1–2, 1–6 rows, fin pitch 0.64–1.81 mm, face 0.75–5 m/s; CFD with factors from tests of 16 dry 5 mm coils). Herringbone wavy: Bacellar 2016 (Do 2–5 mm, Pt/Do and Pl/Do 1.25–4, 2–10 rows, fin pitch 0.5–2.5 mm, face 0.5–7 m/s; CFD only). Micro-fin tubes: boiling NIST TN 2224 (2.1–12 mm, G 48–859 kg/(m²·s), R410A and R32 in the data), condensation Cavallini et al. 2009 (G 75–600; 16–28 % low on average against R515B in a 5 mm tube), two-phase Δp Diani et al. 2014 (G 200–600). Not covered: plain fins on 5 mm tubes with Pt above 3·Do (Wang 2000 with a warning) and wet-surface correlations for such tubes (dry j and f with the enthalpy method). Δp of the wavy fin by the printed equation is 7–22 % above the author's own tables for 2–4 rows.

## Збірка та перевірка

```
npm ci
npm test           # баланси, звірка з прикладами python-hvac і NIST, пластинчасті, суміші, кожухотрубні, трубки 5 мм
npm run build      # dist/index.html: самодостатня сторінка (CoolProp WASM вбудовано)
```
