// Ready networks to start from.
import { SYS, type Sys } from './calc';
import { part } from './parts';
import { add, setRun, type Item, type Node, type Pt, type Term } from './net';
import { beside, type Net, type Role } from './pair';

/** the open network and, if there is one, the other network of the building */
export interface Project extends Net { name: string; twin: Net | null }
export type ExampleId = 'office' | 'exhaust' | 'flat' | 'unit' | 'both' | 'empty';
const X: Pt = { x: 1, y: 0, z: 0 }, Xm: Pt = { x: -1, y: 0, z: 0 }, Y: Pt = { x: 0, y: 1, z: 0 }, Ym: Pt = { x: 0, y: -1, z: 0 }, Z: Pt = { x: 0, y: 0, z: 1 }, Zm: Pt = { x: 0, y: 0, z: -1 };
type Lng = (uk: string, en: string) => string;

export function example(id: ExampleId, L: Lng): Project {
  const sys: Sys = JSON.parse(JSON.stringify(SYS)) as Sys, nodes: Node[] = [];
  const put = (from: number, dir: Pt, len: number, term?: Partial<Term>, side?: 'D' | 'S') => { const k = add(nodes, from, dir, len, side, term); if (!k) throw new Error('example ' + id); return k; };
  const at = (k: number) => nodes.find(n => n.id === k)!;
  const items = (k: number, ...v: Item[]) => { at(k).items.push(...v); };
  const one = (role: Role = 'sup') => ({ sys, nodes, role, at: { x: 0, y: 0, z: 0 }, twin: null });
  if (id === 'both') {
    // the supply unit of the example 'unit' and an exhaust network that gives its heat away in the same recovery unit
    const p = example('unit', L), g = L('Витяжна решітка', 'Exhaust grille');
    Object.assign(sys, { shape: 'q', hmax: 300, tLink: 'suc', tS: 21, rhS: 40, vT: 6, vB: 5, vE: 3 });
    let k = put(0, X, 6, { name: g, q: 275, kind: 'dp', v: 20 }, 'S'); items(k, part('recup', { v: 140, at: 0.3 }), part('filter', { v: 60, at: 0.55 }), part('silencer', { v: 20, at: 0.8 })); k = put(k, Z, 1.2);
    [[Y, 2], [Ym, 2.5], [Y, 2.5]].forEach(([d, l], i) => { const nx = put(k, X, 3), b = put(k, d as Pt, l as number, { name: `${g} ${i + 1}`, q: 275, kind: 'dp', v: 20 }); setRun(nodes, b, { sh: 'r' }); items(b, part('fire', { at: 0.6 })); k = nx; });
    setRun(nodes, 1, { ins: 50 }); at(k).brk = true; at(k).term!.name = g + ' 4'; setRun(nodes, k, { sh: 'r' });
    const o = put(0, Xm, 1.5, { name: L('Викид над дахом', 'Roof outlet'), q: 0, kind: 'z', v: 1.3 }, 'D'), t = put(o, Z, 3); setRun(nodes, o, { ins: 50 }); items(t, part('check', { at: 0.4 }));
    const twin: Net = { sys, nodes, role: 'exh', at: { x: 0, y: 0, z: 0 } }; twin.at = beside(twin, p)!;
    return { ...p, twin, name: L('Приплив і витяжка 1200 / 1100 м³/год', 'Supply and exhaust, 1200 / 1100 m³/h') };
  }
  if (id === 'office') {
    // supply unit: rectangular trunk under the ceiling, eight diffusers, outdoor air through a louvre
    sys.shape = 'q'; sys.hmax = 300; sys.ahu = 250; sys.tD = 18; sys.tS = -22; sys.rhD = 30; sys.rhS = 85; sys.tA = 20; sys.rhA = 50; sys.vT = 6; sys.vB = 4; sys.vE = 3;
    const name = L('Дифузор', 'Diffuser');
    let k = put(0, X, 2, { name, q: 350, kind: 'dp', v: 25 }, 'D'); items(k, part('silencer', { mode: 'dp', v: 20, len: 0 }));
    k = put(k, Z, 2); k = put(k, X, 3);
    let n = 0;
    for (let g = 0; g < 4; g++) {
      const next = g < 3 ? put(k, X, 4) : 0;
      for (const s of g < 3 ? [Y, Ym] : [Y]) { const b = put(k, s, 2.5 + (g === 1 ? 1.5 : 0), { name: `${name} ${++n}`, q: 350, kind: 'dp', v: 25 }), e = put(b, Zm, 0.4); setRun(nodes, b, { sh: 'r' }); at(e).bend = 'r'; }
      if (next) k = next; else { const b = put(k, Ym, 2.5, { name: `${name} ${++n}`, q: 350, kind: 'dp', v: 25 }); put(b, Zm, 0.4); setRun(nodes, b, { sh: 'r' }); }
    }
    const a = put(0, Xm, 1.5, { name: L('Зовнішня решітка', 'Outdoor louvre'), q: 0, kind: 'dp', v: 30 }, 'S'); items(a, part('damper', { mode: 'z', v: 0.3, len: 0 })); const b = put(a, Z, 1.5), c = put(b, Xm, 1.5); void c;
    setRun(nodes, a, { ins: 50 });
    return { ...one(), name: L('Приплив, офіс 2800 м³/год', 'Office supply, 2800 m³/h') };
  }
  if (id === 'exhaust') {
    // round exhaust system with a roof outlet
    sys.vT = 7; sys.vB = 5; sys.vE = 4; sys.tA = 22;
    const g = L('Витяжна решітка', 'Exhaust grille');
    let k = put(0, Xm, 2, { name: g + ' 1', q: 200, kind: 'dp', v: 20 }, 'S'); items(k, part('silencer', { mode: 'dp', v: 15, len: 0 }));
    k = put(k, Zm, 1.5); k = put(k, Xm, 2.5);
    [[Y, 3, 200], [Ym, 4, 300], [Y, 2, 150]].forEach(([d, l, q], i) => { const nx = put(k, Xm, 3); put(k, d as Pt, l as number, { name: `${g} ${i + 2}`, q: q as number, kind: 'dp', v: 20 }); k = nx; });
    k = put(k, Ym, 2);
    const o = put(0, Z, 3, { name: L('Викид над дахом', 'Roof outlet'), q: 0, kind: 'z', v: 1.3 }, 'D'); items(o, part('check', { mode: 'z', v: 1.5, len: 0 })); setRun(nodes, o, { zone: 'b' });
    return { ...one('exh'), name: L('Витяжка 850 м³/год', 'Exhaust, 850 m³/h') };
  }
  if (id === 'flat') {
    // ventilation unit of a flat, plastic ducts, one supply branch per room
    sys.mat = 'plastic'; sys.dias = '75 90 110 125 160 200'; sys.vT = 4; sys.vB = 3; sys.vE = 2.5; sys.ahu = 60; sys.hmax = 200; sys.tol = 10; sys.leak = 'C';
    let k = put(0, X, 1, { name: L('Спальня', 'Bedroom'), q: 60, kind: 'dp', v: 12 }, 'D'); items(k, part('silencer', { mode: 'dp', v: 8, len: 0 }));
    const rooms: [Pt, number, number, string][] = [[Y, 3, 90, L('Вітальня', 'Living room')], [Ym, 2, 30, L('Кабінет', 'Study')], [Y, 2.5, 40, L('Дитяча', 'Child’s room')]];
    for (const [d, l, q, name] of rooms) { const nx = put(k, X, 2.5); const e = put(k, d, l, { name, q, kind: 'dp', v: 12 }); put(e, Zm, 0.3); k = nx; }
    put(k, Zm, 0.3);
    const a = put(0, Xm, 1.2, { name: L('Повітрозабір', 'Air intake'), q: 0, kind: 'dp', v: 10 }, 'S'); items(a, part('filter', { mode: 'dp', v: 40, len: 0 })); put(a, Y, 2);
    return { ...one(), name: L('Квартира 220 м³/год', 'Flat, 220 m³/h') };
  }
  if (id === 'unit') {
    // supply unit put together from components: intake, filter, heat recovery, fan, heater; a duct fan helps the far branch
    sys.shape = 'q'; sys.hmax = 300; sys.tLink = 'suc'; sys.tS = -22; sys.rhS = 85; sys.vT = 6; sys.vB = 5; sys.vE = 3;
    const name = L('Дифузор', 'Diffuser');
    let k = put(0, X, 3, { name, q: 300, kind: 'dp', v: 25 }, 'D'); items(k, part('heater', { v: 40, tx: 20, at: 0.25 }), part('silencer', { v: 25, at: 0.65 }));
    k = put(k, X, 2);
    [[Y, 2.5], [Ym, 3], [Y, 3]].forEach(([d, l], i) => { const nx = put(k, X, 3), b = put(k, d as Pt, l as number, { name: `${name} ${i + 1}`, q: 300, kind: 'dp', v: 25 }), e = put(b, Zm, 0.4); setRun(nodes, b, { sh: 'r' }); items(b, i === 1 ? part('vav', { v: 20, at: 0.6 }) : part('fire', { at: 0.6 })); void e; k = nx; });
    at(k).brk = true; setRun(nodes, k, { sh: 'r' }); const far = put(k, X, 5), end = put(far, Y, 9); at(end).term!.name = name + ' 4'; items(far, part('fan', { v: 70, qn: 300, at: 0.35 }), part('silencer', { v: 10, len: 600, at: 0.75 })); items(end, part('filter', { v: 60, at: 0.4 }));
    const a = put(0, Xm, 6, { name: L('Зовнішня решітка', 'Outdoor louvre'), q: 0, kind: 'dp', v: 30 }, 'S');
    items(a, part('flex', { at: 0.08 }), part('recup', { v: 160, tx: 21, eta: 75, at: 0.32 }), part('filter', { v: 100, at: 0.65 }), part('damper', { at: 0.88 })); setRun(nodes, a, { ins: 50 });
    return { ...one(), name: L('Приплив із рекуперацією 1200 м³/год', 'Supply with heat recovery, 1200 m³/h') };
  }
  return { ...one(), name: L('Нова система', 'New system') };
}
