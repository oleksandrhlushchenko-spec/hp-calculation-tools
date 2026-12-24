// Interface texts: Ukrainian and English.
export type Lang = 'uk' | 'en';
let lang: Lang = 'uk';
export const setLang = (l: Lang) => { lang = l; };
export const getLang = () => lang;
/** number with the decimal separator of the language and a true minus sign */
export function num(v: number, d = 2): string {
  if (!Number.isFinite(v)) return '—';
  const s = v.toFixed(d);
  return (lang === 'uk' ? s.replace('.', ',') : s).replace(/^-(?=\d)/, '−').replace(/^−(0[.,]?0*)$/, '$1');
}
/** text of the key with {name} replaced */
export function t(k: string, v?: Record<string, string | number>): string {
  let s = D[k]?.[lang === 'uk' ? 0 : 1] ?? k;
  if (v) for (const n in v) s = s.replace(`{${n}}`, String(v[n]));
  return s;
}
export const L = (uk: string, en: string) => (lang === 'uk' ? uk : en);

const D: Record<string, [string, string]> = {
  'app.sub': ['течія повітря в пленумах і каналах, розрахунок на відеокарті', 'air flow in plenums and ducts, computed on the graphics card'],
  'mb.menu': ['Меню', 'Menu'], 'mb.params': ['Параметри', 'Parameters'], 'mb.done': ['Готово', 'Done'],
  'menu.reset': ['Скинути', 'Reset'], 'menu.save': ['Зберегти', 'Save'], 'menu.open': ['Відкрити', 'Open'], 'menu.csv': ['Таблиця CSV', 'CSV table'],
  'menu.saveT': ['Записати вихідні дані у файл JSON', 'Write the inputs to a JSON file'], 'menu.openT': ['Відкрити збережений файл JSON', 'Open a saved JSON file'],
  'th.auto': ['Тема системи', 'System theme'], 'th.light': ['Світла тема', 'Light theme'], 'th.dark': ['Темна тема', 'Dark theme'],
  'kind.h': ['Що рахувати', 'What to compute'], 'kind.plenum': ['Пленум з патрубками', 'Plenum with pipes'], 'kind.duct': ['Канал з переходом', 'Duct with a transition'], 'kind.check': ['Перевірка: раптове розширення', 'Check: sudden expansion'],
  'go': ['Розрахувати', 'Compute'], 'halt': ['Зупинити', 'Stop'],
  'g.air': ['Повітря', 'Air'], 'g.body': ['Корпус пленума', 'Plenum body'], 'g.win': ['Вікна вентиляторів', 'Fan windows'], 'g.pipes': ['Патрубки', 'Pipes'],
  'g.duct': ['Канал', 'Duct'], 'g.sheet': ['Перфорований лист', 'Perforated sheet'], 'g.mesh': ['Сітка', 'Grid'], 'g.solver': ['Розв’язувач', 'Solver'],
  'f.flow': ['Витрата повітря', 'Air flow'], 'f.tAir': ['Температура', 'Temperature'],
  'f.wIn': ['Ширина біля блока', 'Width at the unit'], 'f.wOut': ['Ширина біля патрубків', 'Width at the pipes'], 'f.h': ['Висота', 'Height'], 'f.len': ['Довжина пленума', 'Plenum length'],
  'f.taper': ['з неї розширення', 'widening part of it'], 'f.pipeL': ['Довжина патрубків', 'Pipe length'],
  'f.nP': ['Кількість', 'Count'], 'f.dP': ['Діаметр', 'Diameter'], 'f.pitch': ['Крок', 'Pitch'], 'f.own': ['Розташування', 'Position'], 'own.no': ['в один ряд', 'in a row'], 'own.yes': ['кожен окремо', 'each its own'],
  'f.sec': ['Переріз', 'Section'], 'sec.rect': ['прямокутний', 'rectangular'], 'sec.round': ['круглий', 'round'],
  'f.aW': ['Ширина на вході', 'Inlet width'], 'f.aH': ['Висота на вході', 'Inlet height'], 'f.bW': ['Ширина на виході', 'Outlet width'], 'f.bH': ['Висота на виході', 'Outlet height'],
  'f.aD': ['Діаметр на вході', 'Inlet diameter'], 'f.bD': ['Діаметр на виході', 'Outlet diameter'],
  'f.l1': ['Довжина до переходу', 'Length before'], 'f.l2': ['Довжина переходу', 'Transition length'], 'f.l3': ['Довжина після', 'Length after'], 'f.off': ['Зсув виходу вбік', 'Sideways shift'], 'f.skew': ['Перекіс швидкості на вході', 'Inlet velocity skew'],
  'f.sheet': ['Лист', 'Sheet'], 'no': ['немає', 'none'], 'yes': ['є', 'fitted'], 'f.shX': ['Відстань від входу', 'Distance from the inlet'], 'f.shMode': ['Опір', 'Resistance'], 'sh.free': ['за живим перерізом', 'by free area'], 'sh.K': ['коефіцієнт K', 'coefficient K'],
  'f.shF': ['Живий переріз', 'Free area'], 'f.shK': ['Коефіцієнт опору K', 'Loss coefficient K'], 'sh.is': ['K = {k} (тонкий лист, гострі крайки)', 'K = {k} (thin sheet, sharp edges)'],
  'f.dx': ['Розмір комірки', 'Cell size'], 'f.chk': ['Комірок у вхідній щілині', 'Cells in the inlet gap'], 'f.cpu': ['Рахувати на', 'Compute on'], 'cpu.no': ['відеокарті', 'graphics card'], 'cpu.yes': ['процесорі', 'processor'],
  'f.U': ['Швидкість у ґратці', 'Lattice velocity'], 'f.nu': ['В’язкість ґратки', 'Lattice viscosity'], 'f.Cs': ['Стала Смагоринського', 'Smagorinsky constant'], 'f.pass': ['Проходів об’єму', 'Domain passes'],
  'w.y': ['y, мм', 'y, mm'], 'w.z': ['z, мм', 'z, mm'], 'w.w': ['шир.', 'width'], 'w.h': ['вис.', 'height'], 'w.q': ['частка', 'share'], 'w.d': ['Ø, мм', 'Ø, mm'], 'w.add': ['+ додати', '+ add'], 'w.del': ['Прибрати', 'Remove'],
  'w.note': ['y — вбік від середини, z — угору; частка — внесок вікна у витрату.', 'y is sideways from the centre, z is up; share is the part of the flow through the window.'],
  'u.mm': ['мм', 'mm'], 'u.m3h': ['м³/год', 'm³/h'], 'u.ms': ['м/с', 'm/s'], 'u.pa': ['Па', 'Pa'], 'u.s': ['с', 's'], 'u.min': ['хв', 'min'], 'u.pcs': ['шт.', 'pcs'], 'u.gb': ['ГБ', 'GB'], 'u.mb': ['МБ', 'MB'], 'u.mln': ['млн', 'M'],
  'i.cells': ['Комірок', 'Cells'], 'i.steps': ['кроків', 'steps'], 'i.mem': ['Пам’ять', 'Memory'], 'i.time': ['Час', 'Time'], 'i.dev': ['Рахує', 'Runs on'], 'i.perD': ['на діаметр', 'per diameter'], 'i.probe': ['шукаю відеокарту…', 'looking for a graphics card…'], 'i.cpu': ['процесор, одне ядро', 'processor, one core'],
  'k.spread': ['Розкид', 'Spread'], 'k.min': ['Найменша', 'Lowest'], 'k.max': ['Найбільша', 'Highest'], 'k.v': ['У патрубках', 'In the pipes'], 'k.dp': ['Втрати, оцінка', 'Loss, estimate'],
  'k.back': ['Назад тече', 'Reversed'], 'k.drift': ['Коливання', 'Drift'], 'k.cells': ['Комірок', 'Cells'], 'k.cv': ['Нерівн. виходу', 'Unevenness'], 'k.zeta': ['Коефіцієнт втрат', 'Loss coefficient'], 'k.vin': ['На вході', 'Inlet'], 'k.vout': ['На виході', 'Outlet'],
  'k.loss': ['Втрати, 10 h', 'Loss, 10 h'], 'k.th': ['Теорія', 'Theory'], 'k.rise': ['Зростання тиску', 'Pressure rise'], 'k.err': ['Відхилення', 'Deviation'], 'k.speed': ['Розв’язувач', 'Solver'],
  'k.pipe': ['патрубок', 'pipe'], 'k.maxarea': ['перерізу, макс.', 'of a section, max'], 'k.halves': ['часток за час', 'of shares in time'],
  's.ready': ['Готово до розрахунку.', 'Ready to compute.'], 's.stale': ['Параметри змінено, результати нижче — від попереднього розрахунку.', 'The parameters have changed; the results below are from the previous run.'],
  's.prep': ['Готую сітку…', 'Preparing the grid…'], 's.run': ['Розрахунок: {p} %, лишилось {r}', 'Computing: {p} %, {r} left'], 's.warm': ['течія встановлюється', 'the flow settles'], 's.avg': ['осереднення', 'averaging'],
  's.done': ['Розраховано за {s} · {m} млн комірок/с · {d}', 'Computed in {s} · {m} M cells/s · {d}'], 's.stopped': ['Розрахунок зупинено.', 'The run was stopped.'],
  's.finer': ['Перевірити на сітці {d} мм', 'Check on a {d} mm grid'],
  'n.mesh': ['Лише {n} комірок на діаметр патрубка: для висновків потрібно 45 і більше (3–4 мм для Ø160–200).', 'Only {n} cells across a pipe: conclusions need 45 or more (3–4 mm for Ø160–200).'],
  'n.meshD': ['Лише {n} комірок на найменший розмір каналу: для висновків потрібно 45 і більше.', 'Only {n} cells across the smallest duct size: conclusions need 45 or more.'],
  'n.drift': ['Витрати ще коливаються на {d} %: збільште кількість проходів об’єму.', 'The flows still drift by {d} %: raise the number of domain passes.'],
  'n.dp': ['Втрати тиску завищені на 40–60 % на перевірці: для підбору вентилятора не використовуйте.', 'The pressure loss is 40–60 % too high in the check: do not select a fan by it.'],
  'n.soft': ['WebGPU працює через програмну емуляцію, а не на відеокарті: буде повільно.', 'WebGPU runs in software emulation, not on a graphics card: it will be slow.'],
  'n.nogpu': ['WebGPU недоступний: рахує одне ядро процесора, у сотні разів повільніше. Відкрийте сторінку в Chrome або Edge чи візьміть комірку 15 мм.', 'WebGPU is not available: one processor core computes, hundreds of times slower. Open the page in Chrome or Edge, or take 15 mm cells.'],
  'n.intel': ['Рахує вбудована графіка. Якщо в ноутбуці є окрема відеокарта: Параметри Windows → Система → Дисплей → Графіка → додайте браузер → «Висока продуктивність», тоді перезапустіть браузер.', 'The integrated graphics computes. If the laptop has a separate graphics card: Windows Settings → System → Display → Graphics → add the browser → High performance, then restart the browser.'],
  'bad.nowin': ['Додайте хоча б одне вікно вентилятора.', 'Add at least one fan window.'], 'bad.nopipe': ['Додайте хоча б один патрубок.', 'Add at least one pipe.'], 'bad.taper': ['Розширення довше за пленум.', 'The widening part is longer than the plenum.'],
  'bad.win': ['Вікно {n} виходить за стінку біля блока.', 'Window {n} reaches over the wall at the unit.'], 'bad.pipe': ['Патрубок {n} виходить за стінку пленума.', 'Pipe {n} reaches over the plenum wall.'], 'bad.cross': ['Патрубки {a} і {b} перетинаються.', 'Pipes {a} and {b} overlap.'],
  'bad.share': ['Сума часток вікон має бути більшою за нуль.', 'The window shares must add up to more than zero.'], 'bad.sheet': ['Лист надто близько до входу або виходу для цієї сітки.', 'The sheet is too close to the inlet or the outlet for this grid.'],
  'bad.tail': ['Для цієї сітки остання ділянка має бути не коротша за {l} мм (або зменште комірку).', 'On this grid the last part must be at least {l} mm long (or take smaller cells).'], 'bad.coarse': ['Сітка надто груба для цих розмірів.', 'The grid is too coarse for these sizes.'],
  'bad.field': ['{f}: потрібно {v}', '{f}: must be {v}'], 'bad.size': ['Сітка завелика для цієї відеокарти: найбільше {m} млн комірок. Збільште комірку.', 'The grid is too large for this graphics card: {m} M cells at most. Take larger cells.'], 'bad.cpusize': ['Для процесора беріть не більше 4 млн комірок.', 'Take at most 4 M cells on the processor.'],
  'gpu.none': ['Відеокарта недоступна.', 'No graphics card is available.'], 'gpu.size': ['Сітка завелика для цієї відеокарти.', 'The grid is too large for this graphics card.'], 'gpu.mem': ['Не вистачило пам’яті відеокарти. Збільште комірку або закрийте інші програми.', 'The graphics card ran out of memory. Take larger cells or close other programs.'],
  'gpu.lost': ['Відеокарта перервала розрахунок (збій драйвера або нестача пам’яті). Запустіть ще раз, за потреби з більшою коміркою.', 'The graphics card dropped the run (driver reset or lack of memory). Start again, with larger cells if needed.'],
  'gpu.nan': ['Розрахунок розійшовся. Зменште швидкість у ґратці до 0,03 або збільште в’язкість ґратки до 0,001 (група «Розв’язувач»).', 'The run diverged. Lower the lattice velocity to 0.03 or raise the lattice viscosity to 0.001 (the Solver group).'],
  't.scheme': ['Схема', 'Scheme'], 't.flow': ['Потік', 'Flow'], 't.d3': ['3D', '3D'], 't.prof': ['Профіль', 'Profile'], 't.conv': ['Збіжність', 'Convergence'], 't.cmp': ['Порівняння', 'Comparison'], 't.meth': ['Методика', 'Method'],
  'sc.plan': ['вид згори', 'top view'], 'sc.side': ['вид збоку', 'side view'], 'sc.end': ['вид на патрубки, пунктир — вікна вентиляторів', 'pipe side, dashed: fan windows'], 'sc.unit': ['блок', 'unit'], 'sc.sheet': ['лист', 'sheet'],
  'tb.pipe': ['Патрубок', 'Pipe'], 'tb.flow': ['Витрата, м³/год', 'Flow, m³/h'], 'tb.share': ['Частка, %', 'Share, %'], 'tb.dev': ['Від середньої, %', 'From the mean, %'], 'tb.v': ['Швидкість, м/с', 'Velocity, m/s'], 'tb.d': ['Ø, мм', 'Ø, mm'],
  'q.speed': ['Швидкість', 'Speed'], 'q.ux': ['Уздовж осі', 'Along the axis'], 'q.p': ['Тиск', 'Pressure'], 'q.mean': ['Середнє', 'Average'], 'q.now': ['Миттєве', 'Instant'], 'q.trace': ['Рух', 'Motion'], 'q.png': ['PNG', 'PNG'],
  'fl.plan': ['Згори, z = {v} мм', 'From above, z = {v} mm'], 'fl.side': ['Збоку, y = {v} мм', 'From the side, y = {v} mm'], 'fl.cross': ['Поперек, x = {v} мм', 'Across, x = {v} mm'], 'fl.none': ['Поле швидкостей з’явиться після запуску розрахунку.', 'The velocity field appears once a run starts.'],
  'fl.uxn': ['Синє — течія назад, до входу.', 'Blue is flow back towards the inlet.'], 'fl.pn': ['Тиск відносно виходу; абсолютні втрати завищені.', 'Pressure relative to the outlet; the losses are overestimated.'],
  'd3.hint': ['Тягніть, щоб обернути; колесо або щипок — масштаб.', 'Drag to turn; wheel or pinch to zoom.'], 'd3.pause': ['Пауза', 'Pause'], 'd3.play': ['Пуск', 'Play'],
  'pr.p': ['Тиск уздовж потоку', 'Pressure along the flow'], 'pr.x': ['x від входу, мм', 'x from the inlet, mm'], 'pr.py': ['тиск відносно виходу, Па', 'pressure relative to the outlet, Pa'], 'pr.ps': ['статичний', 'static'], 'pr.pt': ['повний', 'total'],
  'pr.cv': ['Нерівномірність і зворотна течія', 'Unevenness and reversed flow'], 'pr.cvy': ['%', '%'], 'pr.cvl': ['відхилення швидкості від середньої в перерізі', 'velocity deviation from the section mean'], 'pr.back': ['частка перерізу зі зворотною течією', 'share of the section with reversed flow'], 'pr.pipes': ['патрубки', 'pipes'], 'pr.none': ['Профіль з’явиться після розрахунку.', 'The profile appears after a run.'],
  'co.h': ['Витрата через виходи під час розрахунку', 'Flow through the outlets during the run'], 'co.x': ['кроки, тис.', 'steps, thousand'], 'co.y': ['частка вхідної витрати, %', 'share of the inlet flow, %'], 'co.avg': ['початок осереднення', 'average starts'], 'co.none': ['Графік з’явиться після запуску розрахунку.', 'The chart appears once a run starts.'], 'co.out': ['вихід', 'outlet'],
  'co.note': ['Миттєві значення: коливання після початку осереднення — це турбулентність, а не похибка. У результат іде середнє.', 'Instant values: the swings after the average starts are turbulence, not an error. The result is the average.'],
  'cm.none': ['Тут з’являться всі розрахунки: порівнюйте варіанти з листом і без нього та різні сітки.', 'All runs appear here: compare variants with and without the sheet and different grids.'], 'cm.h': ['Витрата по патрубках, % від середньої', 'Flow per pipe, % of the mean'], 'cm.x': ['номер патрубка', 'pipe number'],
  'cm.case': ['Варіант', 'Variant'], 'cm.dx': ['Комірка, мм', 'Cell, mm'], 'cm.sheet': ['Лист K', 'Sheet K'], 'cm.spread': ['Розкид, %', 'Spread, %'], 'cm.range': ['Мін…макс, м³/год', 'Min…max, m³/h'], 'cm.dp': ['Втрати, Па', 'Loss, Pa'], 'cm.time': ['Час', 'Time'], 'cm.load': ['Відкрити', 'Load'], 'cm.clear': ['Очистити список', 'Clear the list'], 'cm.cv': ['Нерівн. виходу, %', 'Outlet unevenness, %'],
  'ck.h': ['Перевірка за Борда — Карно', 'Check against Borda–Carnot'], 'ck.x': ['Відстань, h', 'Distance, h'], 'ck.loss': ['Втрати', 'Loss'], 'ck.rise': ['Зростання тиску', 'Pressure rise'], 'ck.th': ['Теорія', 'Theory'],
  'ck.note': ['Раптове розширення 1:2 між двома пластинами; h — висота вхідної щілини, коефіцієнти — від динамічного тиску на вході. Перевірка показує межу точності розв’язувача на вашій відеокарті.', 'Sudden expansion 1:2 between two plates; h is the height of the inlet gap, the coefficients refer to the inlet dynamic pressure. The check shows how accurate the solver is on your graphics card.'],
  'm.badfile': ['Не вдалося прочитати файл.', 'The file could not be read.'],
};
