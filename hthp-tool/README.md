# HTHP Calculation tool

Розрахунок циклів високотемпературних теплових насосів в одній HTML-сторінці. Властивості рідин рахує [CoolProp](https://coolprop.org) (збірка JavaScript/WebAssembly) просто в браузері, зокрема для сумішей довільного складу.

> **EN.** Cycle calculator for high-temperature heat pumps in a single HTML page; fluid properties by CoolProp (JavaScript/WebAssembly) in the browser, including mixtures of any composition. Interface in Ukrainian and English.

## Можливості

- **Цикли:** одноступеневий суб- або транскритичний з РТО (IHX), двоступеневий з відкритим економайзером, каскад, ланцюг з N теплових насосів з випарниками послідовно, ланцюг з випарниками й конденсаторами/ГО послідовно (протитік), ланцюг з паралельними випарниками й послідовними конденсаторами.
- **Робочі речовини:** R290, R600, R600a, R601, R601a, R1270, R717, R744, R134a, R152a, R32, R245fa, R365mfc, R1233zd(E), R1234yf, R1234ze(E), R1234ze(Z), R1336mzz(Z); бінарні й потрійні суміші (R717 — лише чистий).
- **Джерело й споживач:** вода або повітря (температура, вологість) з обох боків; пара як споживач (тиск, температура живильної води).
- **Оптимум тиску** нагнітання за COP з обмеженнями p max і t₂ max.
- **Підбір холодоагенту:** перебір чистих речовин і сумішей з фільтрами класу безпеки, GWP і мінімального тиску кипіння.
- Діаграми p-h і T-s, профілі теплообмінників, ексергетичний аналіз, трубопроводи, звіт PDF і Excel.

> **Публічна версія (MIT).** Моделі компресорів виробників не входять (їхні дані не можна поширювати): компресор задається ізоентропним ККД або моделлю з власного файлу, завантаженого в групі «Компресор» → «Модель з бази» (як зробити файл — [compressor-files](../compressor-files/), формат — [docs/compressor-file.md](docs/compressor-file.md)). Файл не надсилається нікуди й зберігається лише в браузері.
>
> **Public edition (MIT).** Manufacturers' compressor models are not included (their data may not be redistributed): the compressor is given by its isentropic efficiency or by a model from your own file, loaded in the Compressor group → Model from the database (how to make the file: [compressor-files](../compressor-files/); format: [docs/compressor-file.md](docs/compressor-file.md)). The file is not sent anywhere and stays in the browser.

## Збірка та перевірка

```
npm ci
npm run build      # dist/index.html: самодостатня сторінка (CoolProp WASM вбудовано)
npm test           # баланси енергії й ексергії, звірка з CoolProp та TESPy
npm run ref        # перебудова еталона tests/ref.json (Python + CoolProp)
```

`vendor/coolprop/` містить збірку CoolProp 8.2.0 для JavaScript/WebAssembly (MIT) з невеликим патчем, див. `SOURCE.md` там же.
