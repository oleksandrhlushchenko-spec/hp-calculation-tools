// Duties from the HTHP Calculation tool ("Size in HE", packets made by HTHP 0.1.18 + duty export): read from the
// page address and from a file, turned into the page inputs; the inputs reproduce the refrigerant inlet state and the
// flow of water / air of the duty
(globalThis as unknown as { self: object }).self = {};
import { loadCP } from './node_cp';
await loadCP();
const app = await import('../src/ui/app');
const { dutySet, parsePacket, packetFromHash } = await import('../src/ui/hthp');
const { solvePlate } = await import('../src/core/plate');
const { solveCoil } = await import('../src/core/coil');
const { solveCascade } = await import('../src/core/cascade');
let fails = 0;
const ok = (name: string, c: boolean, info = '') => { console.log((c ? 'ok   ' : 'FAIL ') + name + '  ' + info); if (!c) fails++; };
const PK = [{"app": "HTHP Calculation tool", "ver": "dev", "at": "", "name": "single R290 default GC", "duty": {"v": 1, "key": "GC", "kind": "gc", "fluid": {"names": ["Propane"], "w": [1], "label": "R290"}, "m": 0.297265, "Q": 100000, "pIn": 5347310.0, "pOut": 5347310.0, "tIn": 137.8, "tOut": 73.0, "hIn": 740179.0, "hOut": 403779.0, "sec": {"medium": "water", "tIn": 70.0, "tOut": 130.0, "m": 0.395445, "V": 1.45575, "p": 450000}}}, {"app": "HTHP Calculation tool", "ver": "dev", "at": "", "name": "single R290 ihx air src EVAP", "duty": {"v": 1, "key": "EVAP", "kind": "evap", "fluid": {"names": ["Propane"], "w": [1], "label": "R290"}, "m": 0.229785, "Q": 55997.8, "pIn": 446133.0, "pOut": 446133.0, "tIn": -2.0, "tOut": 8.0, "hIn": 346234.0, "hOut": 589931.0, "te": -2.0, "xIn": 0.400439, "sh": 10.0, "tLiq": 54.0429, "sec": {"medium": "air", "tIn": 10, "tOut": 5, "m": 8.25415, "V": 24069.3, "rh": 0.8}}}, {"app": "HTHP Calculation tool", "ver": "dev", "at": "", "name": "single R600 sub GC", "duty": {"v": 1, "key": "GC", "kind": "cond", "fluid": {"names": ["n-Butane"], "w": [1], "label": "R600"}, "m": 0.245945, "Q": 100000, "pIn": 1257290.0, "pOut": 1257290.0, "tIn": 101.678, "tOut": 53, "hIn": 737216.0, "hOut": 330621.0, "sec": {"medium": "water", "tIn": 50, "tOut": 90, "m": 0.597094, "V": 2.17538, "p": 300000}, "tc": 90.3121, "tb": 90.3121, "sc": 37.3121}}, {"app": "HTHP Calculation tool", "ver": "dev", "at": "", "name": "single mix R290/R601 EVAP", "duty": {"v": 1, "key": "EVAP", "kind": "evap", "fluid": {"names": ["Propane", "n-Pentane"], "w": [0.8, 0.2], "label": "R290/R601 80/20 %"}, "m": 0.242943, "Q": 56155.7, "pIn": 328730.0, "pOut": 328730.0, "tIn": -2.31594, "tOut": 30.0, "hIn": 342438.0, "hOut": 573586.0, "te": 20.0, "xIn": 0.501092, "sh": 10, "tLiq": 73.0, "sec": {"medium": "water", "tIn": 35, "tOut": 30, "m": 2.69043, "V": 9.74282, "p": 300000}}}, {"app": "HTHP Calculation tool", "ver": "dev", "at": "", "name": "cascade CAS", "duty": {"v": 1, "key": "CAS", "kind": "casc", "fluid": {"names": ["Propane"], "w": [1], "label": "R290"}, "m": 0.206889, "Q": 67303.9, "pIn": 1799340.0, "pOut": 1799340.0, "tIn": 71.3078, "tOut": 52.2677, "hIn": 669058.0, "hOut": 343743.0, "tc": 52.2677, "tb": 52.2677, "sc": 0, "casc": {"fluid": {"names": ["n-Butane"], "w": [1], "label": "R600"}, "te": 47.2677, "tLiq": 93.0, "sh": 5, "m": 0.303451, "hIn": 440535.0, "hOut": 662331.0}}}, {"app": "HTHP Calculation tool", "ver": "dev", "at": "", "name": "chainEC 3 air sink M3.GC", "duty": {"v": 1, "key": "M3.GC", "kind": "cond", "fluid": {"names": ["Propane"], "w": [1], "label": "R290"}, "m": 0.0858491, "Q": 26173.8, "pIn": 3381450.0, "pOut": 3381450.0, "tIn": 109.337, "tOut": 73, "hIn": 714312.0, "hOut": 409430.0, "sec": {"medium": "air", "tIn": 70, "tOut": 85.7045, "m": 1.48204, "V": 5718.3, "rh": 0.3}, "tc": 84.1288, "tb": 84.1288, "sc": 11.1288}}];
for (const raw of PK) {
  const p = parsePacket(JSON.stringify(raw))!, d = p.duty, v = dutySet(d, 'plate');
  const i = { ...structuredClone(app.DEFAULTS), hx: v.hx, kind: v.kind, ...v.set } as typeof app.DEFAULTS;
  // a large exchanger of each type: only the states and flows are checked here
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let r: any;
  if (v.kind === 'casc') r = solveCascade(app.toCascade({ ...i, plN: 60 }));
  else if (v.hx === 'air') r = solveCoil(app.toCore({ ...i, Nr: 6, Nt: 60, L: 3000, Nc: 30 }));
  else r = solvePlate(app.toPlate({ ...i, plL: 520, plW: 195, plB: 2.2, plLam: 8, plT: 0.4, plDp: 42, plN: 60 }));
  const dh = r.ref ? Math.abs(r.ref.hIn - d.hIn) : 0, secM = r.sec?.m ?? r.air?.mDry;
  // cascade: side B flow of the duty (the B inlet is saturated liquid at tLiq, the outlet at its superheat)
  const dm = d.sec ? Math.abs(secM / d.sec.m - 1) : d.casc ? Math.abs(r.B.m / r.A.m / (d.casc.m / d.m) - 1) : 0;
  // cascade: side B enthalpy rise per kg as in the duty (B inlet taken from casc.hIn); the flow ratio itself differs by
  // ~0.5 % because side A leaves at 0.5 K subcooling for 0 (noted)
  const dB = d.casc ? Math.abs(r.Q / r.B.m / (d.casc.hOut - d.casc.hIn) - 1) : 0;
  const tolM = d.casc ? 0.006 : 0.005;
  if (d.casc) ok(`${p.name}: side B Δh per kg of the duty (inlet h from HTHP)`, r.ok && dB < 0.001 && v.set.csInMode === 'h', `${(dB * 100).toFixed(3)} %`);
  ok(`${p.name}: ${v.hx} ${v.kind} solved, inlet h and ${d.sec?.medium ?? 'side B'} flow of the duty`, r.ok && dh < 500 && dm < tolM, `${r.err ?? ''} Δh ${dh.toFixed(0)} J/kg, flow ${(dm * 100).toFixed(2)} %`);
}
// address: base64url of UTF-8 JSON (Cyrillic name)
const pk0 = { ...PK[0], name: 'Газоохолоджувач / конденсатор' };
const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(pk0)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const h = packetFromHash('#hthp=' + b64);
ok('address: packet with a Cyrillic name read back', !!h && h.name === pk0.name && h.duty.kind === 'gc');
ok('not a duty: null', parsePacket('{"x":1}') === null && parsePacket('not json') === null && packetFromHash('#other') === null);
let newer = '';
try { parsePacket(JSON.stringify({ ...PK[0], duty: { ...PK[0].duty, v: 99 } })); } catch (e) { newer = (e as Error).message; }
ok('a newer format: says so', newer === 'hd.newer');
const cs = dutySet(PK.find(x => x.duty.kind === 'casc')!.duty as never, 'air');
ok('cascade: plate, subcooling 0 -> 0.5 K with a note', cs.hx === 'plate' && cs.set.sc === 0.5 && cs.notes.includes('hd.n.sc'));
const mx = dutySet(PK.find(x => x.duty.fluid.names.length > 1)!.duty as never, 'shell');
ok('mixture: own mixture, shares sum 100 %, shell kept', mx.hx === 'shell' && mx.set.fluid === 'mix' && Math.abs((mx.set.mixW as number[]).reduce((a, b) => a + b, 0) - 100) < 1e-9);
// evaporator outlet given as quality (IHX boils the rest, HTHP 0631b65): target x, no superheat
{
  const raw = structuredClone(PK[3]) as { duty: Record<string, unknown> };
  Object.assign(raw.duty, { v: 2, xOut: 0.9, sh: 0 });
  const p = parsePacket(JSON.stringify(raw))!, v = dutySet(p.duty, 'plate');
  const i = { ...structuredClone(app.DEFAULTS), hx: v.hx, kind: v.kind, ...v.set } as typeof app.DEFAULTS;
  const r = solvePlate(app.toPlate({ ...i, plL: 520, plW: 195, plB: 2.2, plLam: 8, plT: 0.4, plDp: 42, plN: 60 }));
  ok('evap xOut 0.9: target x, outlet quality 0.9', v.set.tgt === 'x' && v.set.xOut === 0.9 && !('sh' in v.set) && r.ok && Math.abs(r.ref.xOut - 0.9) < 0.01, `${r.err ?? ''} x ${r.ref?.xOut?.toFixed(3)}`);
  const v2 = dutySet(PK[1].duty as never, 'plate');
  ok('evap without xOut: superheat as before', v2.set.tgt === 'sh' && v2.set.sh === 10);
}
// HTHP audit 9510b28: format v 2, superheat below 0.5 K, outlet quality not above the inlet, missing kind fields
{
  const d1 = structuredClone(PK[1].duty) as Record<string, unknown>;
  const sh0 = dutySet({ ...d1, sh: 0 } as never, 'plate');
  ok('evap sh 0 without xOut: 0.5 K with a note', sh0.set.sh === 0.5 && sh0.notes.includes('hd.n.sh'));
  const xw = dutySet({ ...d1, v: 2, xOut: 0.41 } as never, 'plate');
  ok('evap xOut <= xIn + 0.02: note', xw.notes.includes('hd.n.xout') && !xw.notes.includes('hd.n.sh'));
  ok('format v 2 read', parsePacket(JSON.stringify({ ...PK[1], duty: { ...d1, v: 2, xOut: 0.9 } }))?.duty.xOut === 0.9);
  const drop = (k: number, f: string) => { const r = structuredClone(PK[k]) as { duty: Record<string, unknown> }; delete r.duty[f]; return parsePacket(JSON.stringify(r)); };
  const dropB = () => { const r = structuredClone(PK[4]) as { duty: { casc: Record<string, unknown> } }; delete r.duty.casc.te; return parsePacket(JSON.stringify(r)); };
  ok('missing te / tc / pIn / casc / casc.te: not a duty', drop(1, 'te') === null && drop(2, 'tc') === null && drop(0, 'pIn') === null && drop(4, 'casc') === null && dropB() === null);
  ok('xOut not a number: not a duty', parsePacket(JSON.stringify({ ...PK[1], duty: { ...d1, xOut: 'a' } })) === null);
}
{
  const raw = structuredClone(PK[4]) as { duty: { casc: Record<string, unknown> } };
  delete raw.duty.casc.hIn;
  const v = dutySet(parsePacket(JSON.stringify(raw))!.duty, 'plate');
  ok('cascade packet without casc.hIn: liquid t as before', v.set.csInMode === 'tliq' && v.set.csTLiq === 93);
}
console.log(fails ? `${fails} FAILED` : 'all ok');
if (fails) process.exit(1);
