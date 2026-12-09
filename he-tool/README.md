# HE Calculation tool

Розрахунок теплообмінників в одній HTML-сторінці: оребрені повітряні (труба за трубою), паяні пластинчасті та кожухотрубні. Властивості рідин рахує [CoolProp](https://coolprop.org) (JavaScript/WebAssembly) у браузері, зокрема готові суміші холодоагентів, власні суміші й розсоли.

> **EN.** Heat-exchanger rating in a single HTML page: finned-tube air coils (tube by tube), brazed plate and shell-and-tube heat exchangers; fluid properties by CoolProp (JavaScript/WebAssembly) in the browser, including refrigerant blends, user mixtures and brines. Interface in Ukrainian and English.

## Можливості

- **Повітряні:** випарник, конденсатор, газоохолоджувач, рідинний охолоджувач; ребра плоскі, хвилясті, жалюзійні; суха й волога поверхня (Braun, Klein, Mitchell); контури, протитік або прямоток.
- **Пластинчасті паяні:** випарник, конденсатор, газоохолоджувач, рідина/рідина (Martin/VDI, Amalfi 2016, Yan 1999, Longo 2015).
- **Кожухотрубні:** DX-випарник, конденсатор (газ у міжтрубному просторі або в трубах), газоохолоджувач, рідина/рідина; гладкі труби й труби з мікроребрами або накатаними ребрами (Bell–Delaware, NIST TN 2224, NISTIR 6095 і 6333, Nusselt–Kern, Beatty–Katz).
- **Робочі речовини:** чисті холодоагенти, 23 готові суміші, власні суміші до 3 компонентів, вода, гліколі, розсоли CoolProp INCOMP.
- Цілі: перегрів, переохолодження, температура на виході або витрата.

Код написано заново за першоджерелами (список — у вкладці «Метод» сторінки). Коефіцієнти звірено з NIST EVAP-COND, python-hvac (MIT) і ht (MIT); код цих програм не включено. Сторонні компоненти сторінки: [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

## Збірка та перевірка

```
npm ci
npm test           # баланси, звірка з прикладами python-hvac і NIST, пластинчасті, суміші, кожухотрубні
npm run build      # dist/index.html: самодостатня сторінка (CoolProp WASM вбудовано)
```
