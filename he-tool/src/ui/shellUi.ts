// Pages of the shell-and-tube heat exchanger: side view and cross-section, profiles along the tube path, geometry and
// the Bell–Delaware factors, method.
import type { ShellResult, ShellInput } from '../core/shell';
import { t, num, getLang } from './i18n';
import { plot, esc } from './plot';

const L = (uk: string, en: string) => (getLang() === 'uk' ? uk : en);
const kv = (k: string, v: string) => `<tr><th>${k}</th><td>${v}</td></tr>`;
/** a count with its noun: Ukrainian 1 / 2–4 / 5+ forms, English singular / plural */
function plural(n: number, uk: [string, string, string], en: [string, string]): string {
  if (getLang() !== 'uk') return n === 1 ? en[0] : en[1];
  const d = n % 10, h = n % 100;
  return d === 1 && h !== 11 ? uk[0] : d >= 2 && d <= 4 && (h < 12 || h > 14) ? uk[1] : uk[2];
}

/** side view (heads, passes, baffles, nozzles) and the cross-section of the bundle */
export function shellSvg(r: ShellResult, inp: ShellInput, narrow = false, nameA = inp.fluid.name, nameB = inp.sec.fluid.name): string {
  const g = inp.geom, a = r.a;
  const W = narrow ? 420 : 800, H = narrow ? 600 : 392;
  const x0 = narrow ? 150 : 130, x1 = narrow ? 370 : 520, y0 = 74, hS = 170, y1 = y0 + hS;
  const tubeA = inp.placeA === 'tube';
  const cT = tubeA ? 'A' : 'B', cS = tubeA ? 'B' : 'A';
  let o = `<svg class="scheme shell" viewBox="0 0 ${W} ${H}" role="img">`;
  // heads and shell
  o += `<rect class="hd" x="${x0 - 34}" y="${y0 - 6}" width="34" height="${hS + 12}" rx="10"/><rect class="hd" x="${x1}" y="${y0 - 6}" width="30" height="${hS + 12}" rx="10"/>`;
  o += `<rect class="sh" x="${x0}" y="${y0}" width="${x1 - x0}" height="${hS}"/>`;
  // passes: bands of tubes
  const bh = (hS - 20) / g.Np, by = (k: number) => y0 + 10 + k * bh;
  for (let k = 0; k < g.Np; k++) {
    for (let q = 1; q <= 3; q++) { const y = by(k) + q * bh / 4; o += `<line class="tb t${cT}" x1="${x0}" x2="${x1}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`; }
    const ym = by(k) + bh / 2, fwd = k % 2 === 0, xa = x0 + (x1 - x0) * 0.08, xb = xa + 28;
    const [s0, s1] = fwd ? [xa, xb] : [xb, xa];
    o += `<path class="ah${cT}" d="M${s1 + (fwd ? -7 : 7)} ${ym - 5}L${s1} ${ym}L${s1 + (fwd ? -7 : 7)} ${ym + 5}"/><line class="f${cT}" x1="${s0}" x2="${s1}" y1="${ym}" y2="${ym}"/>`;
  }
  // pass partitions in the heads: front between passes 0|1, 2|3 …, rear between 1|2, 3|4 …
  for (let k = 0; k + 1 < g.Np; k++) {
    const y = by(k + 1), front = k % 2 === 0;
    o += front ? `<line class="pp" x1="${x0 - 34}" x2="${x0}" y1="${y}" y2="${y}"/>` : `<line class="pp" x1="${x1}" x2="${x1 + 30}" y1="${y}" y2="${y}"/>`;
  }
  // baffles: alternately from the top and from the bottom, leaving the cut
  const zs: number[] = [0]; for (const Lc of a.comp) zs.push(zs[zs.length - 1] + Lc);
  const X = (z: number) => x0 + (x1 - x0) * z / g.L;
  const startAtL = r.cells.length ? (inp.arrangement === 'counter') === (g.Np % 2 === 1) : false;
  const cut = Math.max(0.15, Math.min(0.45, g.Bc)) * hS;
  const nb = a.Nb, show = nb <= 60;
  if (show) for (let b = 1; b <= nb; b++) {
    // order along the shell flow: the first baffle the flow meets is solid at the top (the inlet nozzle is on top)
    const kFlow = startAtL ? nb + 1 - b : b;
    const fromTop = kFlow % 2 === 1, x = X(zs[b]);
    o += fromTop ? `<line class="bf" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${y0}" y2="${(y1 - cut).toFixed(1)}"/>` : `<line class="bf" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${(y0 + cut).toFixed(1)}" y2="${y1}"/>`;
  }
  // shell flow: from the inlet nozzle (on top) down through the window of each baffle in turn, to the outlet nozzle
  {
    const xs = a.comp.map((_, j) => (X(zs[j]) + X(zs[j + 1])) / 2);
    const bx = zs.slice(1, -1).map(X);
    const xin = startAtL ? xs[xs.length - 1] : xs[0], xout = startAtL ? xs[0] : xs[xs.length - 1];
    const bOrder = startAtL ? bx.slice().reverse() : bx;
    const pts: string[] = [`${xin.toFixed(1)},${y0 - 22}`, `${xin.toFixed(1)},${y0 + 14}`];
    if (show) bOrder.forEach((x, k) => pts.push(`${x.toFixed(1)},${(k % 2 === 0 ? y1 - cut / 2 : y0 + cut / 2).toFixed(1)}`));
    const outTop = !show || nb % 2 === 0;
    pts.push(`${xout.toFixed(1)},${outTop ? y0 + 14 : y1 - 14}`, `${xout.toFixed(1)},${outTop ? y0 - 22 : y1 + 22}`);
    o += `<polyline class="sf f${cS}" points="${pts.join(' ')}"/>`;
    o += `<rect class="nz n${cS}" x="${xin - 9}" y="${y0 - 22}" width="18" height="22"/><rect class="nz n${cS}" x="${xout - 9}" y="${outTop ? y0 - 22 : y1}" width="18" height="22"/>`;
    const tIn = tubeA ? r.sec.tIn : r.ref.tIn, tOut = tubeA ? r.sec.tOut : r.ref.tOut;
    const anc = (x: number) => (x < (x0 + x1) / 2 ? 'start' : 'end'), dx = (x: number) => (x < (x0 + x1) / 2 ? -9 : 9);
    o += `<text class="io s${cS}" x="${xin + dx(xin)}" y="${y0 - 30}" text-anchor="${anc(xin)}">${esc(t('pl.in'))} ${num(tIn, 1)} °C</text>`;
    o += `<text class="io s${cS}" x="${xout + dx(xout)}" y="${outTop ? y0 - 30 : y1 + 38}" text-anchor="${anc(xout)}">${esc(t('pl.out'))} ${num(tOut, 1)} °C</text>`;
  }
  // tube nozzles: inlet on the front head at the first pass, outlet front (even passes) or rear (odd)
  {
    const tIn = tubeA ? r.ref.tIn : r.sec.tIn, tOut = tubeA ? r.ref.tOut : r.sec.tOut;
    const yi = by(0) + bh / 2, yo = by(g.Np - 1) + bh / 2, rearOut = g.Np % 2 === 1;
    o += `<line class="f${cT}" x1="${x0 - 70}" x2="${x0 - 34}" y1="${yi}" y2="${yi}"/><path class="ah${cT}" d="M${x0 - 41} ${yi - 5}L${x0 - 34} ${yi}L${x0 - 41} ${yi + 5}"/>`;
    o += `<text class="io s${cT}" x="${x0 - 74}" y="${yi - 3}" text-anchor="end">${esc(t('pl.in'))}</text><text class="io s${cT}" x="${x0 - 74}" y="${yi + 12}" text-anchor="end">${num(tIn, 1)} °C</text>`;
    if (rearOut) {
      o += `<line class="f${cT}" x1="${x1 + 30}" x2="${x1 + 64}" y1="${yo}" y2="${yo}"/><path class="ah${cT}" d="M${x1 + 57} ${yo - 5}L${x1 + 64} ${yo}L${x1 + 57} ${yo + 5}"/>`;
      const xr = narrow ? W - 4 : x1 + 36, an = narrow ? ' text-anchor="end"' : '';
      o += `<text class="io s${cT}" x="${xr}" y="${yo + 20}"${an}>${esc(t('pl.out'))}</text><text class="io s${cT}" x="${xr}" y="${yo + 35}"${an}>${num(tOut, 1)} °C</text>`;
    } else {
      o += `<line class="f${cT}" x1="${x0 - 34}" x2="${x0 - 70}" y1="${yo}" y2="${yo}"/><path class="ah${cT}" d="M${x0 - 63} ${yo - 5}L${x0 - 70} ${yo}L${x0 - 63} ${yo + 5}"/>`;
      o += `<text class="io s${cT}" x="${x0 - 74}" y="${yo - 3}" text-anchor="end">${esc(t('pl.out'))}</text><text class="io s${cT}" x="${x0 - 74}" y="${yo + 12}" text-anchor="end">${num(tOut, 1)} °C</text>`;
    }
  }
  const caption = `Ø ${num(g.Ds * 1e3, 0)} × ${num(g.L * 1e3, 0)} ${t('u.mm')} · ${g.Np} ${plural(g.Np, ['хід', 'ходи', 'ходів'], ['pass', 'passes'])} · ${nb} ${plural(nb, ['перегородка', 'перегородки', 'перегородок'], ['baffle', 'baffles'])}${show ? '' : ' (' + L('не показані', 'not drawn') + ')'}`;
  o += `<text class="lbl" x="${(x0 + x1) / 2}" y="${y1 + 58}" text-anchor="middle">${esc(caption)}</text>`;
  // cross-section
  const cx = narrow ? W / 2 : 704, cy = narrow ? y1 + 170 : y0 + hS / 2, R = narrow ? 92 : 82;
  o += `<circle class="sh" cx="${cx}" cy="${cy}" r="${R}"/>`;
  const sc = R / (g.Ds / 2), rOtl = (a.bd.Dotl / 2 - g.Do / 2) * sc, pt = g.Pt * sc, rt = Math.max(0.6, g.Do / 2 * sc);
  if (pt >= 2.2) {
    // a regular layout cut by the outer tube limit, as many tubes as given
    const ang = g.layout, pts: [number, number][] = [];
    const dx = ang === 30 ? pt : ang === 60 ? pt * 0.866 * 2 : ang === 45 ? pt * 1.414 : pt;
    const dy = ang === 30 ? pt * 0.866 : ang === 60 ? pt * 0.5 : ang === 45 ? pt * 0.707 : pt;
    const shiftRows = ang !== 90;
    const nRow = Math.ceil(rOtl / dy) + 1;
    for (let iy = -nRow; iy <= nRow; iy++) {
      const off = shiftRows && Math.abs(iy) % 2 === 1 ? dx / 2 : 0;
      const nCol = Math.ceil(rOtl / dx) + 1;
      for (let ix = -nCol; ix <= nCol; ix++) { const px = ix * dx + off, py = iy * dy; if (px * px + py * py <= rOtl * rOtl) pts.push([px, py]); }
    }
    pts.sort((p, q) => (p[0] ** 2 + p[1] ** 2) - (q[0] ** 2 + q[1] ** 2));
    for (const [px, py] of pts.slice(0, g.Nt)) o += `<circle class="tc t${cT}" cx="${(cx + px).toFixed(1)}" cy="${(cy + py).toFixed(1)}" r="${rt.toFixed(2)}"/>`;
  } else o += `<circle class="tz t${cT}" cx="${cx}" cy="${cy}" r="${rOtl.toFixed(1)}"/>`;
  const yc = cy - R + 2 * R * g.Bc, xc = Math.sqrt(Math.max(0, R * R - (yc - cy) ** 2));
  o += `<line class="bc" x1="${(cx - xc).toFixed(1)}" x2="${(cx + xc).toFixed(1)}" y1="${yc.toFixed(1)}" y2="${yc.toFixed(1)}"/>`;
  o += `<text class="lbl" x="${cx}" y="${cy + R + 20}" text-anchor="middle">${g.Nt} × Ø ${num(g.Do * 1e3, 2)} · ${L('крок', 'pitch')} ${num(g.Pt * 1e3, 1)} (${g.layout}°)</text>`;
  // legend: one line per side
  const lg = (cls: string, y: number, txt: string) => `<rect class="lg ${cls}" x="${narrow ? 20 : x0}" y="${y - 9}" width="14" height="10"/><text class="lbl" x="${(narrow ? 20 : x0) + 20}" y="${y}">${esc(txt)}</text>`;
  o += lg('lA', H - 34, `${t('pl.A')}: ${nameA} (${tubeA ? L('у трубах', 'in the tubes') : L('у міжтрубному просторі', 'in the shell')})`);
  o += lg('lB', H - 14, `${t('pl.B')}: ${nameB} (${tubeA ? L('у міжтрубному просторі', 'in the shell') : L('у трубах', 'in the tubes')})`);
  return o + '</svg>';
}

/** the main numbers of both sides and of the passes under the drawing */
export function shellTable(r: ShellResult, inp: ShellInput): string {
  const R = r.ref, S = r.sec, tp = inp.kind === 'evap' || inp.kind === 'cond', tubeA = inp.placeA === 'tube';
  const A = `<table class="kvt">`
    + kv(t('k.mA'), `${num(r.m * 3600, 1)} ${t('u.kgh')}`)
    + kv(L('t вхід / вихід', 't in / out'), `${num(R.tIn, 2)} / ${num(R.tOut, 2)} °C`)
    + (tp ? kv(L('t насичення вхід / вихід', 'Saturation t in / out'), `${num(R.tSatIn, 2)} / ${num(R.tSatOut, 2)} °C`) : '')
    + (R.glide > 0.05 ? kv(L('Глайд (роса − кипіння)', 'Glide (dew − bubble)'), `${num(R.glide, 2)} K`) : '')
    + kv(L('Тиск вхід / вихід', 'Pressure in / out'), `${num(R.pIn / 1e5, 3)} / ${num(R.pOut / 1e5, 3)} ${t('u.bar')}`)
    + kv('Δp', `${num(R.dp / 1e3, 2)} ${t('u.kPa')}` + (tubeA ? ` (${L('камери', 'heads')} ${num(r.tube.dpRet / 1e3, 2)})` : ''))
    + kv(tubeA ? L('Масова швидкість у трубі', 'Tube mass flux') : L('Масова швидкість у пучку', 'Cross-flow mass flux'), `${num(R.G, 1)} kg/(m²s)`)
    + kv(tubeA ? L('Швидкість у трубі (max)', 'Tube velocity (max)') : L('Швидкість у пучку', 'Cross-flow velocity'), `${num(R.v, 2)} ${t('u.ms')}`)
    + kv(L('α середнє', 'Mean α'), `${num(R.hMean, 0)} W/(m²K)`)
    + kv(L('Заправка', 'Hold-up'), `${num(R.charge, R.charge < 1 ? 3 : 2)} ${t('u.kg')}`)
    + '</table>';
  const B = `<table class="kvt">`
    + kv(L('Витрата', 'Flow'), `${num(S.V, 2)} ${t('u.m3h')} · ${num(S.m * 3600, 0)} ${t('u.kgh')}`)
    + kv(L('t вхід / вихід', 't in / out'), `${num(S.tIn, 2)} / ${num(S.tOut, 2)} °C`)
    + kv('Δp', `${num(S.dp / 1e3, 2)} ${t('u.kPa')}` + (!tubeA ? ` (${L('камери', 'heads')} ${num(r.tube.dpRet / 1e3, 2)})` : ''))
    + kv(tubeA ? L('Швидкість у пучку / у вікні', 'Cross-flow / window velocity') : L('Швидкість у трубі', 'Tube velocity'), tubeA ? `${num(r.shell.vCross, 2)} / ${num(r.shell.vWin, 2)} ${t('u.ms')}` : `${num(S.v, 2)} ${t('u.ms')}`)
    + kv('Re', num(S.Re, 0))
    + kv(L('α середнє', 'Mean α'), `${num(S.hMean, 0)} W/(m²K)`)
    + '</table>';
  const O = `<table class="kvt">`
    + kv(L('Площа зовнішня / внутрішня', 'Area outside / inside'), `${num(r.a.Ao, 2)} / ${num(r.a.Ai, 2)} ${t('u.m2')}`)
    + kv(L('K (на зовнішню площу)', 'U (outside area)'), `${num(r.U, 0)} W/(m²K)`) + kv('UA', `${num(r.UA, 0)} W/K`)
    + kv(L('Середній ΔT = Q/UA', 'Mean ΔT = Q/UA'), `${num(r.lmtd, 2)} K`)
    + kv(L('Найменший ΔT (пінч)', 'Smallest ΔT (pinch)'), `${num(r.pinch, 2)} K`)
    + kv(L('Перегородок / відсіків', 'Baffles / compartments'), `${r.a.Nb} / ${r.a.comp.length}`)
    + kv(L('Ітерацій (сума)', 'Iterations (total)'), `${r.iters}`)
    + '</table>';
  // passes
  const K = 273.15;
  let s = `<div class="tw"><table class="tt"><thead><tr><th>${L('Хід', 'Pass')}</th><th>${L('t у трубах вхід', 'Tube t in')}, °C</th><th>${L('вихід', 'out')}, °C</th>${tp && tubeA ? `<th>x ${L('вхід', 'in')}</th><th>x ${L('вихід', 'out')}</th>` : ''}<th>Q, ${t('u.kW')}</th><th>${L('частка', 'share')}</th></tr></thead><tbody>`;
  const P = r.profile, Qt = r.cells.reduce((a, row) => a + row.reduce((b, v) => b + v, 0), 0);
  for (let k = 0; k < inp.geom.Np; k++) {
    const pk = P.filter(p => p.pass === k); if (!pk.length) continue;
    const q = r.cells[k].reduce((b, v) => b + v, 0);
    const xs = (x: number) => (Number.isFinite(x) ? (x <= 0 ? t('s.leg.l') : x >= 1 ? t('s.leg.v') : num(x, 3)) : '—');
    s += `<tr><td>${k + 1}</td><td>${num(pk[0].TT, 2)}</td><td>${num(pk[pk.length - 1].TT, 2)}</td>${tp && tubeA ? `<td>${xs(pk[0].x)}</td><td>${xs(pk[pk.length - 1].x)}</td>` : ''}<td>${num(Math.abs(q) / 1e3, 2)}</td><td>${num(Qt ? q / Qt * 100 : 0, 0)} %</td></tr>`;
  }
  s += `</tbody></table></div><p class="note">${L('t у трубах — середня по першій і останній ділянці ходу.', 'Tube t is the mean of the first and the last step of the pass.')}</p>`;
  void K;
  return `<div class="three"><div><h3>${t('pl.A')}</h3>${A}</div><div><h3>${t('pl.B')}</h3>${B}</div><div><h3>${L('Разом', 'Overall')}</h3>${O}</div></div>` + s;
}

export function shellProfiles(r: ShellResult, inp: ShellInput): string {
  const P = r.profile; if (!P.length) return '';
  const sx = P.map(p => p.s), Lmax = inp.geom.L * inp.geom.Np;
  const TT = P.map(p => p.TT), TS = P.map(p => p.TS), all = [...TT, ...TS];
  const lo = Math.min(...all), hi = Math.max(...all), pad = Math.max(0.5, (hi - lo) * 0.08);
  const tubeA = inp.placeA === 'tube';
  const lT = tubeA ? t('pl.A') : t('pl.B'), lS = tubeA ? t('pl.B') : t('pl.A');
  const cT = tubeA ? 'c-cycle' : 'c-water', cS = tubeA ? 'c-water' : 'c-cycle';
  const xl = L('Шлях по трубах від входу, м', 'Path along the tubes from the inlet, m');
  const fx = (v: number) => num(v, Lmax < 5 ? 1 : 0);
  const vl = Array.from({ length: inp.geom.Np - 1 }, (_, k) => ({ x: inp.geom.L * (k + 1) }));
  let s = plot({ h: 360, x: { min: 0, max: Lmax, label: xl, fmt: fx }, y: { min: lo - pad, max: hi + pad, label: t('p.T'), fmt: v => num(v, hi - lo < 5 ? 1 : 0) },
    curves: [{ x: sx, y: TT, cls: cT }, { x: sx, y: TS, cls: cS }], vlines: vl,
    legend: [{ label: `${lT} (${L('труби', 'tubes')})`, cls: cT }, { label: `${lS} (${L('міжтрубний, відсік', 'shell, compartment')})`, cls: cS }] });
  if (inp.kind === 'evap' || inp.kind === 'cond') {
    const x = P.map(p => Math.min(1.05, Math.max(-0.05, p.x)));
    s += plot({ h: 240, x: { min: 0, max: Lmax, label: xl, fmt: fx }, y: { min: -0.05, max: 1.05, label: t('p.x') + (tubeA ? '' : ' (' + L('у відсіку', 'in the compartment') + ')'), fmt: v => num(v, 1) }, curves: [{ x: sx, y: x, cls: 'c-lp' }], vlines: vl });
  }
  const hT = P.map(p => p.hT), hS = P.map(p => p.hS), U = P.map(p => p.U), hmax = Math.max(...hT, ...hS);
  s += plot({ h: 280, x: { min: 0, max: Lmax, label: xl, fmt: fx }, y: { min: 0, max: hmax * 1.1, label: t('pl.h'), fmt: v => num(v, 0) },
    curves: [{ x: sx, y: hT, cls: cT }, { x: sx, y: hS, cls: cS }, { x: sx, y: U, cls: 'c-aux' }], vlines: vl,
    legend: [{ label: L('α у трубах', 'α tubes'), cls: cT }, { label: L('α міжтрубний', 'α shell'), cls: cS }, { label: L('K (на зовн. площу)', 'U (outside)'), cls: 'c-aux' }] });
  if (tubeA) {
    const p = P.map(q => q.p / 1e5), plo = Math.min(...p), phi = Math.max(...p), pp = Math.max(0.005, (phi - plo) * 0.1);
    s += plot({ h: 220, x: { min: 0, max: Lmax, label: xl, fmt: fx }, y: { min: plo - pp, max: phi + pp, label: t('p.p'), fmt: v => num(v, phi - plo < 0.2 ? 3 : 2) }, curves: [{ x: sx, y: p, cls: 'c-aux' }], vlines: vl });
  }
  return s;
}

export function shellGeo(r: ShellResult, inp: ShellInput): string {
  const g = inp.geom, a = r.a, b = a.bd, o = r.shell.bd;
  const tube = `<table class="kvt">`
    + kv(L('Зовнішній діаметр / стінка', 'Outside diameter / wall'), `${num(g.Do * 1e3, 2)} / ${num(g.tw * 1e3, 2)} ${t('u.mm')}`)
    + kv(L('Внутрішній діаметр (по западинах)', 'Inside (root) diameter'), `${num(a.Di * 1e3, 2)} ${t('u.mm')}`)
    + (g.inner === 'microfin' && g.mf ? kv(L('Мікроребра всередині', 'Inner micro-fins'), `${g.mf.nf} × ${num(g.mf.e * 1e3, 2)} ${t('u.mm')}, ${num(g.mf.apex, 0)}°`)
      + kv(L('Гідравлічний діаметр / переріз', 'Hydraulic diameter / flow area'), `${num(a.Dh * 1e3, 2)} ${t('u.mm')} / ${num(a.Aca * 1e6, 1)} мм²`)
      + kv(L('Внутрішня площа / гладка', 'Inner area / smooth'), num(a.aiL / (Math.PI * a.Di), 2)) : '')
    + (g.outer === 'lowfin' && g.lf ? kv(L('Низьке оребрення ззовні', 'Outer low fins'), `${num(g.lf.fpm, 0)} ${L('ребер/м', 'fins/m')} (${num(g.lf.fpm * 0.0254, 1)} fpi), h ${num(g.lf.h * 1e3, 2)}, t ${num(g.lf.tf * 1e3, 2)} ${t('u.mm')}`)
      + kv(L('Діаметр по западинах ззовні', 'Outer root diameter'), `${num(a.Dr * 1e3, 2)} ${t('u.mm')}`)
      + kv(L('Зовнішня площа / гладка', 'Outer area / smooth'), num(a.aoL / (Math.PI * g.Do), 2)) : '')
    + kv(L('Теплопровідність матеріалу', 'Material conductivity'), `${num(g.kTube, 0)} W/(m K)`)
    + kv(L('Площа зовнішня / внутрішня', 'Area outside / inside'), `${num(a.Ao, 3)} / ${num(a.Ai, 3)} ${t('u.m2')}`)
    + kv(L('Об’єм у трубах / у міжтрубному', 'Volume in tubes / in shell'), `${num(a.Vt * 1e3, 2)} / ${num(a.Vs * 1e3, 1)} л`)
    + '</table>';
  const bundle = `<table class="kvt">`
    + kv(L('Обичайка (внутр.) × довжина труб', 'Shell (inside) × tube length'), `${num(g.Ds * 1e3, 0)} × ${num(g.L * 1e3, 0)} ${t('u.mm')}`)
    + kv(L('Трубок / ходів / у ході', 'Tubes / passes / per pass'), `${g.Nt} / ${g.Np} / ${num(a.Ntp, 1)}`)
    + kv(L('Найбільше трубок (оцінка)', 'Largest tube count (estimate)'), `${a.NtMax}`)
    + kv(L('Крок / розбивка', 'Pitch / layout'), `${num(g.Pt * 1e3, 2)} ${t('u.mm')} / ${g.layout}°`)
    + kv(L('Сегмент перегородки', 'Baffle cut'), `${num(g.Bc * 100, 0)} %`)
    + kv(L('Перегородок; крок середній / вхід / вихід', 'Baffles; spacing central / inlet / outlet'), `${a.Nb}; ${num(g.Lbc * 1e3, 0)} / ${num(a.Lbi * 1e3, 0)} / ${num(a.Lbo * 1e3, 0)} ${t('u.mm')}`)
    + kv(L('Зазори обичайка–перегородка / труба–отвір / пучок–обичайка', 'Clearances shell–baffle / tube–hole / bundle–shell'), `${num(b.Lsb * 1e3, 2)} / ${num(b.Ltb * 1e3, 2)} / ${num(b.Lbb * 1e3, 1)} ${t('u.mm')}`)
    + '</table>';
  const bd = `<table class="kvt">`
    + kv(L('Переріз поперечного потоку S<sub>m</sub>', 'Cross-flow area S<sub>m</sub>'), `${num(b.Sm * 1e4, 1)} см²`)
    + kv(L('Переріз вікна S<sub>w</sub>', 'Window area S<sub>w</sub>'), `${num(b.Sw * 1e4, 1)} см²`)
    + kv(L('Протічки S<sub>sb</sub> / S<sub>tb</sub>; байпас S<sub>b</sub>', 'Leakage S<sub>sb</sub> / S<sub>tb</sub>; bypass S<sub>b</sub>'), `${num(b.Ssb * 1e4, 2)} / ${num(b.Stb * 1e4, 2)}; ${num(b.Sb * 1e4, 1)} см²`)
    + kv(L('Рядів у поперечному потоці / у вікні', 'Rows in cross flow / in window'), `${num(b.Ntcc, 1)} / ${num(b.Ntcw, 1)}`)
    + kv(L('Re міжтрубного (середній відсік)', 'Shell Re (middle compartment)'), num(o.Re, 0))
    + kv(L('j ідеального пучка', 'Ideal bank j'), num(o.j, 4))
    + kv('J<sub>c</sub> · J<sub>l</sub> · J<sub>b</sub> · J<sub>s</sub> · J<sub>r</sub>', `${num(b.Jc, 3)} · ${num(b.Jl, 3)} · ${num(o.Jb, 3)} · ${num(o.Js, 3)} · ${num(o.Jr, 3)} = ${num(o.J, 3)}`)
    + kv('R<sub>l</sub> · R<sub>b</sub>', `${num(b.Rl, 3)} · ${num(o.Rb, 3)}`)
    + kv(L('α ідеального пучка / з поправками', 'Ideal bank α / corrected'), `${num(o.hIdeal, 0)} / ${num(o.h, 0)} W/(m²K)`)
    + '</table>';
  return `<div class="two"><div><h3>${L('Труба', 'Tube')}</h3>${tube}<h3 style="margin-top:14px">${L('Пучок і перегородки', 'Bundle and baffles')}</h3>${bundle}</div><div><h3>${L('Міжтрубний простір (Bell–Delaware)', 'Shell side (Bell–Delaware)')}</h3>${bd}</div></div>`;
}

export function shellMeth(): string {
  return `<div class="meth"><h3>${L('Модель', 'Model')}</h3><p>${L(
    'Кожухотрубний теплообмінник з сегментними перегородками, прямі труби, 1…8 ходів у трубах (кожух TEMA E). Сторона A — холодоагент (DX-випарник, конденсатор, газоохолоджувач) або рідина; сторона B — вода чи розсіл. A тече в трубах (усі типи) або в міжтрубному просторі (конденсатор «газ в обичайці», рідина/рідина). Метод комірок: перегородки ділять міжтрубний простір на Nb + 1 відсіків, у кожному рідина міжтрубного простору вважається перемішаною; кожен хід труб проходить усі відсіки і розраховується ділянками (крок Хойна) проти стану відсіку. Якщо в межах відсіку робоче тіло міжтрубного простору переходить межу фаз (перегріта пара — конденсація — рідина), відсік ділиться на зони з частками площі за теплом і різницею температур кожної зони. Стани відсіків знаходяться ітераціями з прискоренням Андерсона (кожна ітерація — прохід усіх ходів і баланс відсіків уздовж міжтрубного потоку); тиск на вході DX-випарника (задано точку роси на виході) уточнюється в тих самих ітераціях. Витрата сторони A — за заданим станом на виході. «Протиток» — міжтрубний потік входить з того кінця, де труби виходять (назустріч останньому ходу).',
    'Shell-and-tube heat exchanger with segmental baffles, straight tubes, 1…8 tube passes (TEMA E shell). Side A is the refrigerant (DX evaporator, condenser, gas cooler) or a liquid; side B is water or a brine. A flows in the tubes (all kinds) or in the shell (condenser with the gas in the shell, liquid/liquid). Cell method: the baffles cut the shell into Nb + 1 compartments, the shell fluid in each is taken as mixed; every tube pass crosses all compartments and is marched in steps (Heun) against the compartment state. Where the shell-side fluid crosses a phase boundary inside a compartment (superheated vapour — condensation — liquid), the compartment is split into zones with area shares from the heat and the temperature difference of each zone. The compartment states are found by Anderson-accelerated iteration (each iteration: all passes, then the compartment balances along the shell flow); the DX evaporator inlet pressure (dew point given at the outlet) is part of the same iteration. The side A flow comes from the outlet target. "Counterflow" means the shell fluid enters at the end where the tubes leave (against the last pass).')}</p>`
    + `<h3>${L('Міжтрубний простір', 'Shell side')}</h3><ul>`
    + `<li>${L('Одна фаза: метод Bell–Delaware у формі Taborek J. (1983) Heat Exchanger Design Handbook §3.3 (також Serth R.W., Lestina T. Process Heat Transfer, 2014, гл. 6): j і f ідеального пучка Taborek, поправки J<sub>c</sub>, J<sub>l</sub>, J<sub>b</sub>, J<sub>s</sub>, J<sub>r</sub>; Δp поперечного потоку, вікон і кінцевих відсіків з R<sub>l</sub>, R<sub>b</sub>, R<sub>s</sub>. Зазори за замовчуванням — TEMA (9-те вид., RCB-4.2, 4.3), нерухомі трубні решітки; ущільнювальних смуг немає.', 'Single phase: the Bell–Delaware method as given by Taborek J. (1983) Heat Exchanger Design Handbook §3.3 (also Serth R.W., Lestina T. Process Heat Transfer, 2014, ch. 6): Taborek ideal-bank j and f, corrections J<sub>c</sub>, J<sub>l</sub>, J<sub>b</sub>, J<sub>s</sub>, J<sub>r</sub>; Δp of cross flow, windows and end compartments with R<sub>l</sub>, R<sub>b</sub>, R<sub>s</sub>. Default clearances from TEMA (9th ed., RCB-4.2, 4.3), fixed tube sheets; no sealing strips.')}</li>`
    + `<li>${L('Конденсація на пучку: Nusselt (1916) для горизонтальної труби, 0,725, з h′<sub>fg</sub> = h<sub>fg</sub> + 0,68 c<sub>p</sub>ΔT (Rohsenow) і поправкою на натікання конденсату N<sup>−1/6</sup> (Kern 1958); труби з низьким оребренням — Beatty K.O., Katz D.L. (1948) Chem. Eng. Prog. 44:55–70, ККД кільцевого ребра за Schmidt. Зсув пари не враховано (обережно). Зона збиття перегріву — Bell–Delaware для пари, з конденсацією на холодній стінці (Webb). Переохолодження — Bell–Delaware для рідини при її витраті (наближення: у реальному апараті переохолодження дає затоплена частина пучка).', 'Condensation on the bundle: Nusselt (1916) for a horizontal tube, 0.725, with h′<sub>fg</sub> = h<sub>fg</sub> + 0.68 c<sub>p</sub>ΔT (Rohsenow) and the inundation factor N<sup>−1/6</sup> (Kern 1958); low-fin tubes by Beatty K.O., Katz D.L. (1948) Chem. Eng. Prog. 44:55–70, Schmidt annular fin efficiency. Vapour shear is not counted (conservative). Desuperheating: Bell–Delaware for the vapour, condensing on a cold wall (Webb). Subcooling: Bell–Delaware for the liquid at its flow (an approximation: in a real unit the flooded part of the bundle subcools).')}</li>`
    + `<li>${L('Труби з низьким оребренням в Bell–Delaware: Re за діаметром по западинах, перерізи — з проекцією ребер, α віднесено до площі западин + η·площа ребер.', 'Low-fin tubes in Bell–Delaware: Re on the root diameter, flow areas with the projected fins, α on the root area + η·fin area.')}</li></ul>`
    + `<h3>${L('Труби', 'Tubes')}</h3><ul>`
    + `<li>${L('Гладкі: як у повітряному теплообміннику — Gnielinski, Churchill; кипіння Shah (1982) або Gungor–Winterton; конденсація Cavallini (2006) або Shah (1979); надкритичне охолодження Pitla (2002); Δp Müller-Steinhagen–Heck + прискорення (Zivi).', 'Smooth: as in the air coil — Gnielinski, Churchill; boiling Shah (1982) or Gungor–Winterton; condensation Cavallini (2006) or Shah (1979); supercritical cooling Pitla (2002); Δp Müller-Steinhagen–Heck + acceleration (Zivi).')}</li>`
    + `<li>${L('Мікрооребрені (внутрішні гвинтові мікроребра): геометрія й кипіння — Kedzierski M.A., Lin L. (2022) NIST TN 2224, рівн. (1), (4), (5), (7), для сумішей (8); конденсація — Kedzierski M.A., Goncalves J.M. (1997) NISTIR 6095, рівн. (11); двофазний Δp — Choi J.Y., Kedzierski M.A., Domanski P.A. (1999) NISTIR 6333. α віднесено до дійсної внутрішньої площі. Одна фаза — наша оцінка: α гладкої труби діаметра по западинах, посилення дорівнює збільшенню площі при Re ≥ 10⁴ і спадає до 1 при Re 2300.', 'Micro-fin (inner helical micro-fins): geometry and boiling — Kedzierski M.A., Lin L. (2022) NIST TN 2224, eqs. (1), (4), (5), (7), mixtures (8); condensation — Kedzierski M.A., Goncalves J.M. (1997) NISTIR 6095, eq. (11); two-phase Δp — Choi J.Y., Kedzierski M.A., Domanski P.A. (1999) NISTIR 6333. α on the actual inner area. Single phase — our estimate: smooth-tube α of the root diameter, the enhancement equal to the area ratio at Re ≥ 10⁴, falling to 1 at Re 2300.')}</li>`
    + `<li>${L('Камери: 0,5 швидкісного напору на вході і 2 на кожному повороті (2N<sub>p</sub> − 1,5 разом, Serth). Патрубки не враховані.', 'Heads: 0.5 velocity head at the inlet and 2 at every return (2N<sub>p</sub> − 1.5 in all, Serth). Nozzles are not counted.')}</li>`
    + `<li>${L('Суміші хладагентів: як у пластинчастому (Thome–Shakir, Silver–Bell–Ghaly); для мікрооребрених труб при кипінні — поправка TN 2224 (8) замість Thome–Shakir.', 'Refrigerant mixtures: as for plates (Thome–Shakir, Silver–Bell–Ghaly); for micro-fin boiling the TN 2224 (8) factor instead of Thome–Shakir.')}</li></ul>`
    + `<h3>${L('Перевірка', 'Verification')}</h3><p>${L(
      'Кореляція TN 2224 відтворює приклад рис. 10 (h за x при Re 5000, Bo 10⁻⁴); геометрія мікроребер — трубу NISTIR 6095 (A<sub>i</sub>/L 44,8 проти 44,6 мм, D<sub>h</sub> 5,50 проти 5,45 мм). j ідеального пучка Taborek збігається з пучком Gnielinski (VDI Heat Atlas, як у ht) в межах 5 % при Re 300…30 000. Порівняння з підбором Bitzer за відновленою геометрією (діаметр, довжина, число перегородок, об’єми, швидкості): газоохолоджувач CO₂ GK1433 — у нас 92 кВт і CO₂ на виході 37,6 °C проти 100 кВт і 35 °C, швидкість води в пучку 0,47 проти 0,48 м/с, Δp води 9,8 проти 12,5 кПа; DX-випарник SQD150 (R134a, мікрооребрені труби) — 48,4 кВт при перегріві 5 K проти 50 кВт (+2,9 % запасу). Модель обережна на 6–8 %.',
      'The TN 2224 correlation reproduces the Fig. 10 example (h against x at Re 5000, Bo 10⁻⁴); the micro-fin geometry the NISTIR 6095 tube (A<sub>i</sub>/L 44.8 vs 44.6 mm, D<sub>h</sub> 5.50 vs 5.45 mm). Taborek ideal-bank j agrees with the Gnielinski bank (VDI Heat Atlas, as in ht) within 5 % at Re 300…30 000. Compared with Bitzer selections on a rebuilt geometry (diameter, length, baffle count, volumes, velocities): CO₂ gas cooler GK1433 — ours 92 kW and CO₂ out 37.6 °C vs 100 kW and 35 °C, water cross-flow velocity 0.47 vs 0.48 m/s, water Δp 9.8 vs 12.5 kPa; DX evaporator SQD150 (R134a, micro-fin tubes) — 48.4 kW at 5 K superheat vs 50 kW (+2.9 % margin). The model is 6–8 % conservative.')}</p>`
    + `<h3>${L('Джерела коду й ліцензії', 'Code sources and licences')}</h3><p>${L('Код написано заново за публікаціями. Поправки Bell–Delaware звірено з бібліотекою ht (C. Bell, ліцензія MIT); публікації NIST — праця уряду США, суспільне надбання.', 'The code is written anew from the publications. Bell–Delaware corrections were checked against the ht library (C. Bell, MIT licence); the NIST publications are U.S. Government works in the public domain.')}</p></div>`;
}

export function shellCsv(r: ShellResult): string[][] {
  const rows = [['s_m', 'pass', 'compartment', 'z_m', 't_tube_C', 't_shell_C', 'x', 'p_bar', 'alpha_tube_W_m2K', 'alpha_shell_W_m2K', 'U_W_m2K', 'q_W_m2']];
  for (const p of r.profile) rows.push([p.s, p.pass + 1, p.comp + 1, p.z, p.TT, p.TS, p.x, p.p / 1e5, p.hT, p.hS, p.U, p.q].map(v => String(+(+v).toPrecision(6))));
  return rows;
}
