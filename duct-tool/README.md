# Duct Calculation tool

Calculation of air duct networks as one HTML page: it runs in the browser with no installation and no server. Interface in Ukrainian and English.

Розрахунок мереж повітроводів однією HTML-сторінкою: працює в браузері без встановлення й без сервера.

## What it does

- **Scheme.** The route is drawn in axonometry, plan or elevation, starting from the fan: discharge and suction. Bends, tees, crosses and transitions follow from the geometry.
- **Sizes.** Round or rectangular, by velocity or by Pa/m, from a list of standard sizes; any section can be fixed by hand.
- **Losses.** Friction (Colebrook–White) and local losses per section, critical path, total and static pressure along the path.
- **Components in the ducts.** Dampers, shut-off, fire and check valves, flow controllers, heat recovery, water and electric heaters, coolers, filters, duct fans, silencers, flexible connectors. They are placed by a click and dragged along the duct; each has its own loss, length and duty, a symbol on the scheme and a row in the bill of quantities. The air temperature, density and velocity change behind heat recovery, heaters, coolers and fans.
- **Supply and exhaust.** A project holds one or two networks, each with its own fan, in one scheme. Their heat recovery units are linked: temperatures, real efficiency at unequal flows, heat, condensate and a frost warning; quantities, Excel, DXF and print cover both.
- **Balancing.** Dampers or orifice plates at the junctions, or balancing by sizes; blade angle and orifice diameter.
- **Fan.** Required pressure, typical or own curve, operating point, power, SFP, and the real flows at every end with and without balancing.
- **Leakage** by tightness class A–D, **heat** gain or loss and condensation, **bill of quantities** with sheet area and mass.
- **Files.** Project (JSON), Excel, DXF (3D), print or PDF.

## Limits

- One fan per network, at most one supply and one exhaust network, no loops, one duct on each side of a fan.
- Heat recovery: one linked pair per project; leakage between the streams, moisture recovery and the gain from condensation are not counted; the frost limit is an estimate for plate units.
- Duct fans use a typical curve through one catalogue point.
- Losses of grilles, filters, coils and other components are input data: the starting values must be replaced with catalogue values.
- Coefficients of adjacent fittings are added without their mutual influence. Noise is not calculated.
- The results were checked against independent calculations, not against measurements on a real network.

The sources of the formulas are listed on the Method tab.

## Build

```
npm ci
npm test
npm run build      # -> dist/index.html
```

`tests/ref_fluids.py` and `tests/ref_path.py` make the reference values; they need Python and the package `fluids` and are not part of `npm test`.

Licence: MIT. Third-party material: `THIRD-PARTY-NOTICES.txt`.
