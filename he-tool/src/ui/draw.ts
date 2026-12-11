// Drawings of the results: the coil in section (tubes coloured by the tube-side temperature, the path of one
// circuit), and the profiles along the circuit.
import type { CoilResult, CoilInput } from '../core/coil';
import { orderOf, idleSet } from '../core/coil';
import { t, num } from './i18n';
import { plot, esc } from './plot';

/** colour of a temperature on a blue–red scale */
function tColor(v: number, lo: number, hi: number): string {
  const f = hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0.5;
  // blue (cold) -> teal -> amber -> red (hot)
  const stops = [[37, 99, 235], [13, 148, 136], [217, 119, 6], [220, 38, 38]];
  const x = f * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(x)), u = x - k;
  const c = stops[k].map((a, j) => Math.round(a + (stops[k + 1][j] - a) * u));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export function coilSvg(r: CoilResult, inp: CoilInput, narrow = false): string {
  const g = inp.geom, k = g.Nt / g.Nc;
  const order = orderOf(g, inp);
  // the drawing shows circuit 1 in colour and the next band in grey; the rest of the coil is indicated
  const bands = Math.min(g.Nc, 2), rowsShown = bands * k;
  // a phone gets a narrow drawing: the air and legend lines go under the block, the inlet/outlet labels on two lines
  const W = narrow ? 420 : 760, padL = narrow ? 64 : 170, padR = narrow ? 64 : 170, padT = 34, padB = narrow ? 96 : 48;
  const s = Math.min((W - padL - padR) / (g.Nr * g.Pl + g.Pt * 0.5), 520 / ((rowsShown + 0.5) * g.Pt), 40 / g.Do);
  const H = padT + padB + (rowsShown + 0.5) * g.Pt * s;
  const x0c = padL + ((W - padL - padR) - (g.Nr * g.Pl + g.Pt * 0.5) * s) / 2;
  const cx = (row: number) => x0c + (row + 0.5) * g.Pl * s + g.Pt * 0.25 * s;
  const cy = (row: number, i: number) => padT + (i + 0.5 + (row % 2 ? 0.5 : 0)) * g.Pt * s;
  const rad = Math.max(2.2, g.Do / 2 * s);
  const temps = r.tubes.flatMap(u => [u.tIn, u.tOut]);
  const lo = Math.min(...temps), hi = Math.max(...temps);
  let o = `<svg class="scheme coil" viewBox="0 0 ${W} ${H.toFixed(0)}" role="img">`;
  // fins (the coil block)
  const x0 = x0c, x1 = x0c + (g.Nr * g.Pl + g.Pt * 0.5) * s;
  o += `<rect class="cb" x="${x0}" y="${padT - 6}" width="${(x1 - x0).toFixed(1)}" height="${((rowsShown + 0.5) * g.Pt * s + 12).toFixed(1)}" rx="4"/>`;
  for (let b = 1; b < bands; b++) { const y = padT + b * k * g.Pt * s + 0.25 * g.Pt * s; o += `<line class="cbs" x1="${x0}" x2="${x1}" y1="${y}" y2="${y}"/>`; }
  // air arrows
  const ym = padT + (rowsShown + 0.5) * g.Pt * s / 2;
  if (narrow) {
    const ya = H - 66;
    o += `<g class="airar"><line x1="${x0 - 52}" x2="${x0 - 14}" y1="${ym}" y2="${ym}"/><path d="M${x0 - 14} ${ym - 6}L${x0 - 4} ${ym}L${x0 - 14} ${ym + 6}Z"/>`
      + `<line x1="${x1 + 4}" x2="${x1 + 42}" y1="${ym}" y2="${ym}"/><path d="M${x1 + 42} ${ym - 6}L${x1 + 52} ${ym}L${x1 + 42} ${ym + 6}Z"/></g>`;
    o += `<text class="lbl" x="${W / 2}" y="${ya}" text-anchor="middle">${esc(t('s.air'))}: ${num(r.air.tIn, 1)} °C · ${num(r.air.rhIn * 100, 0)} % → ${num(r.air.tOut, 1)} °C · ${num(r.air.rhOut * 100, 0)} %</text>`;
  } else {
  o += `<g class="airar"><line x1="${x0 - 150}" x2="${x0 - 14}" y1="${ym}" y2="${ym}"/><path d="M${x0 - 14} ${ym - 6}L${x0 - 4} ${ym}L${x0 - 14} ${ym + 6}Z"/>`
    + `<line x1="${x1 + 8}" x2="${x1 + 140}" y1="${ym}" y2="${ym}"/><path d="M${x1 + 140} ${ym - 6}L${x1 + 150} ${ym}L${x1 + 140} ${ym + 6}Z"/></g>`;
  o += `<text class="lbl" x="${x0 - 150}" y="${ym + 20}">${esc(t('s.air'))}</text><text class="lbl" x="${x0 - 150}" y="${ym + 36}">${num(r.air.tIn, 1)} °C · ${num(r.air.rhIn * 100, 0)} %</text>`;
  o += `<text class="lbl" x="${x1 + 150}" y="${ym + 36}" text-anchor="end">${num(r.air.tOut, 1)} °C · ${num(r.air.rhOut * 100, 0)} %</text>`;
  }
  // row numbers
  for (let row = 0; row < g.Nr; row++) o += `<text class="rown" x="${cx(row)}" y="${padT - 12}" text-anchor="middle">${row + 1}</text>`;
  // tubes of the other bands: grey (glycol tubes marked in every band)
  const idle = idleSet(g, inp.idle), isG = (row: number, i: number) => idle.has(row * 10000 + i);
  for (let b = 1; b < bands; b++) for (let row = 0; row < g.Nr; row++) for (let i = 0; i < k; i++) o += `<circle class="${isG(row, i) ? 'tgly' : 'tg'}" cx="${cx(row).toFixed(1)}" cy="${cy(row, b * k + i).toFixed(1)}" r="${rad.toFixed(1)}"/>`;
  for (const key of idle) { const row = Math.floor(key / 10000), i = key % 10000; o += `<circle class="tgly" cx="${cx(row).toFixed(1)}" cy="${cy(row, i).toFixed(1)}" r="${rad.toFixed(1)}"><title>${esc(t('s.gly'))}</title></circle>`; }
  // circuit 1: path and coloured tubes
  let path = '';
  const pt = (ti: number) => cx(order[ti][0]).toFixed(1) + ' ' + cy(order[ti][0], order[ti][1]).toFixed(1);
  const mk = inp.merge ? Math.max(1, Math.round(inp.merge.k)) : 1, mS = inp.merge ? mk * Math.round(inp.merge.n1) : 0;
  if (mS > 0 && mS < order.length) {
    // k branches (every k-th tube of the first k·n1), joined at the first tube after the merge, then one path
    for (let b = 0; b < mk; b++) { for (let j = b; j < mS; j += mk) path += (j === b ? 'M' : 'L') + pt(j); path += 'L' + pt(mS); }
    for (let ti = mS; ti < order.length; ti++) path += (ti === mS ? 'M' : 'L') + pt(ti);
  } else order.forEach((_, ti) => { path += (ti ? 'L' : 'M') + pt(ti); });
  o += `<path class="cpath" d="${path}"/>`;
  order.forEach(([row, pos], ti) => {
    const u = r.tubes[ti]; if (!u) return;
    const tm = (u.tIn + u.tOut) / 2;
    const ph = Number.isFinite(u.xOut) ? (u.xIn > 0 && u.xIn < 1) || (u.xOut > 0 && u.xOut < 1) ? 'tp' : u.xOut >= 1 ? 'v' : 'l' : 'sc';
    o += `<circle class="tc ph-${ph}${u.wetShare > 0.5 ? ' wet' : ''}" cx="${cx(row).toFixed(1)}" cy="${cy(row, pos).toFixed(1)}" r="${rad.toFixed(1)}" fill="${tColor(tm, lo, hi)}"><title>${ti + 1}: ${num(u.tIn, 1)} → ${num(u.tOut, 1)} °C, ${num(Math.abs(u.Q), 0)} W</title></circle>`;
    if (rad >= 7) o += `<text class="tn" x="${cx(row).toFixed(1)}" y="${(cy(row, pos) + 3.5).toFixed(1)}" text-anchor="middle">${ti + 1}</text>`;
  });
  // inlet and outlet of circuit 1, outside the block on the side of their row
  const ioLbl = (row: number, pos: number, word: string, v: number) => {
    const right = row >= g.Nr / 2, y = cy(row, pos);
    const xe = right ? x1 + 6 : x0 - 6, xt = right ? xe + 4 : xe - 4, an = right ? 'start' : 'end';
    const txt = narrow ? `<tspan x="${xt}" dy="-3">${esc(word)}</tspan><tspan x="${xt}" dy="14">${num(v, 1)} °C</tspan>` : `${esc(word)} ${num(v, 1)} °C`;
    return `<line class="iol" x1="${(cx(row) + (right ? rad : -rad)).toFixed(1)}" x2="${xe}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/><text class="io" x="${xt}" y="${(y + (narrow ? 0 : 4)).toFixed(1)}" text-anchor="${an}">${txt}</text>`;
  };
  const [ri, pi] = order[0], [re, pe] = order[order.length - 1];
  o += ioLbl(ri, pi, t('s.in'), r.ref.tIn) + ioLbl(re, pe, t('s.out'), r.ref.tOut);
  // every branch of a k → 1 merge has its own inlet
  const kM = inp.merge ? Math.round(inp.merge.k) : 1;
  for (let b = 1; b < kM && b < order.length; b++) { const [rb, pb] = order[b]; o += ioLbl(rb, pb, t('s.in'), r.ref.tIn); }
  // legend: temperature scale and notes
  const ly = narrow ? H - 40 : H - 18;
  const lx = narrow ? 50 : 60;
  for (let q = 0; q < 40; q++) o += `<rect x="${lx + q * 3}" y="${ly - 8}" width="3.2" height="9" fill="${tColor(lo + (hi - lo) * q / 39, lo, hi)}"/>`;
  o += `<text class="lbl" x="${lx - 6}" y="${ly}" text-anchor="end">${num(lo, 1)}</text><text class="lbl" x="${lx + 126}" y="${ly}">${num(hi, 1)} °C</text>`;
  const cap = inp.merge ? `${t('s.c1m').replace('{k}', String(kM))} · ${g.Nc * kM} → ${g.Nc} ${t('sb.circ')}` : `${t('s.c1')} · ${g.Nc} × ${k} × ${g.Nr}`;
  o += narrow ? `<text class="lbl" x="${W / 2}" y="${H - 14}" text-anchor="middle">${esc(cap)}</text>`
    : `<text class="lbl" x="${lx + 200}" y="${ly}">${esc(cap)}</text>`;
  if (idle.size) o += `<circle class="tgly" cx="${W - 250}" cy="${ly - 4}" r="6"/><text class="lbl" x="${W - 238}" y="${ly}">${esc(t('s.gly'))}</text>`;
  if (inp.kind === 'evap' || inp.kind === 'liq') o += `<circle class="tc wet" cx="${W - 110}" cy="${ly - 4}" r="6" fill="var(--panel2)"/><text class="lbl" x="${W - 98}" y="${ly}">${esc(t('s.leg.wet'))}</text>`;
  return o + '</svg>';
}

export function profilePlots(r: CoilResult, inp: CoilInput): string {
  const P = r.profile; if (!P.length) return '';
  const l = [0, ...P.map(p => p.l)];
  const T = [r.ref.tIn, ...P.map(p => p.T)];
  const tA = [P[0].tAir, ...P.map(p => p.tAir)];
  const all = [...T, ...tA];
  const lo = Math.min(...all), hi = Math.max(...all), pad = Math.max(1, (hi - lo) * 0.08);
  const Lmax = l[l.length - 1];
  const fx = (v: number) => num(v, Lmax < 5 ? 1 : 0);
  // tube boundaries
  const per = r.profile.length / r.tubes.length;
  const vlines = r.tubes.slice(1).map((_, k) => ({ x: Lmax * (k + 1) / r.tubes.length, cls: 'vline' }));
  void per;
  let s = plot({ h: 380, x: { min: 0, max: Lmax, label: t('p.l'), fmt: fx }, y: { min: lo - pad, max: hi + pad, label: t('p.T'), fmt: v => num(v, 0) }, vlines,
    curves: [{ x: l, y: T, cls: 'c-cycle' }, { x: l, y: tA, cls: 'c-src' }],
    legend: [{ label: t('p.tr'), cls: 'c-cycle' }, { label: t('p.ta'), cls: 'c-src' }] });
  const tp = inp.kind === 'evap' || inp.kind === 'cond';
  if (tp) {
    const x = [r.ref.xIn, ...P.map(p => p.x)].map(v => Math.min(1.05, Math.max(-0.05, v)));
    s += plot({ h: 260, x: { min: 0, max: Lmax, label: t('p.l'), fmt: fx }, y: { min: -0.05, max: 1.05, label: t('p.x'), fmt: v => num(v, 1) }, vlines, curves: [{ x: l, y: x, cls: 'c-lp' }] });
  }
  const p = [r.ref.pIn / 1e5, ...P.map(q => q.p / 1e5)];
  const plo = Math.min(...p), phi = Math.max(...p), pp = Math.max(0.01, (phi - plo) * 0.1);
  s += plot({ h: 240, x: { min: 0, max: Lmax, label: t('p.l'), fmt: fx }, y: { min: plo - pp, max: phi + pp, label: t('p.p'), fmt: v => num(v, phi - plo < 0.5 ? 2 : 1) }, vlines, curves: [{ x: l, y: p, cls: 'c-aux' }] });
  const hiv = P.map(q => q.hi), hmax = Math.max(...hiv);
  s += plot({ h: 240, x: { min: 0, max: Lmax, label: t('p.l'), fmt: fx }, y: { min: 0, max: hmax * 1.1, label: t('p.hi'), fmt: v => num(v, 0) }, vlines, curves: [{ x: P.map(q => q.l), y: hiv, cls: 'c-water' }] });
  return s;
}
