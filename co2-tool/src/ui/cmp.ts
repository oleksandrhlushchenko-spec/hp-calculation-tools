// Compressor models in the interface: the settings tab (source of the compressor data, converter frequency range),
// the compressor types of every suction line in the input rail, the "Compressors" tab (allocation of the flow,
// efficiencies, application limits with the operating points).
import { AUTO_DEFAULT, type AutoVar, type AutoSet } from '../core/autopick';
import { CMP_SRC, CMP_HAS, CMP_SRC_TEXT, CMP_SRC_NOTE, MAX_TYPES, STAGES, models, model, evalStage, type CmpType, type StageKey, type StageRes, type CmpModel } from '../core/comp';
import { hasMT2, type Inputs, type Result } from '../core/cycle';
import { t, num, getLang } from './i18n';
import { info, infoRow } from './info';
import { esc } from './plot';

/** name of a source of compressor data: manual efficiencies or a loaded file */
export const srcName = (s: string) => { const x = CMP_SRC_TEXT[s]; return x ? x.name[getLang() === 'uk' ? 0 : 1] : t('src.' + s); };
const srcDesc = (s: string) => {
  const x = CMP_SRC_TEXT[s]; if (!x) return t('srcd.' + s);
  const d = x.desc[getLang() === 'uk' ? 0 : 1];
  return d || t('srcd.n').replace('{n}', String(x.n));
};
const isTwo = (i: Inputs) => i.sys === 's2' || i.sys === 's2p', isPar = (i: Inputs) => i.sys === 's1p' || i.sys === 's2p';
/** the compressor stages of the chosen system */
export function stagesOf(i: Inputs): StageKey[] {
  return STAGES.filter(k => k === 'CM' || (k === 'HP' && isTwo(i)) || (k === 'PAR' && isPar(i)) || (k === 'LT2' && i.lt2Mode === 'on') || (k === 'MT2' && hasMT2(i)));
}
/** subcritical (LT) compressors on the LP stages of a two-stage system, transcritical ones everywhere else */
export const kindOf = (i: Inputs, k: StageKey): 'S' | 'T' => (isTwo(i) && (k === 'CM' || k === 'LT2') ? 'S' : 'T');
export const stageName = (i: Inputs, k: StageKey) => t(k === 'CM' && !isTwo(i) ? 'cs.CM1' : 'cs.' + k);
const CLS: Record<StageKey, string> = { CM: 'c-lp', HP: 'c-mt', PAR: 'c-hp', LT2: 'c-lp2', MT2: 'c-mt2' };

/** a warning key with the stage after a colon ("cw.over:HP") */
export function warnText(i: Inputs, w: string): string {
  const [k, s] = w.split(':');
  return s ? t(k).replace('{s}', stageName(i, s as StageKey)) : t(k);
}

/** a starting choice for a stage: the smallest model that carries the flow with one start / stop compressor and
 *  one on a frequency converter near the middle of its range */
export function autoPick(i: Inputs, r: Result, k: StageKey): CmpType[] {
  const s = r.ok ? r.cs[k] : undefined;
  const list = models(i.cmpSrc).filter(c => c.k === kindOf(i, k));
  if (!list.length) return [];
  if (!s || s.m <= 1e-9) return [{ model: list[0].m, nf: 0, nv: 1 }];
  const need = s.m / (1 + 0.5 * (i.fMin + i.fMax) / 50);
  const rows = list.map(c => ({ c, e: evalStage(k, s, [{ model: c.m, nf: 1, nv: 0 }], i.fMin, i.fMax, i.cmpPhys === 'phys') })).filter(x => x.e && x.e.types[0].ok && x.e.types[0].inEnv);
  rows.sort((a, b) => a.e!.types[0].m1 - b.e!.types[0].m1);
  const one = rows.find(x => x.e!.types[0].m1 >= s.m);
  if (one && one.e!.types[0].m1 <= s.m * 1.6) return [{ model: one.c.m, nf: 0, nv: 1 }];
  const two = rows.find(x => x.e!.types[0].m1 >= need);
  return [{ model: (two ?? rows[rows.length - 1] ?? { c: list[0] }).c.m, nf: 1, nv: 1 }];
}

// ---------- input rail
const modelOptions = (i: Inputs, k: StageKey, cur: string) => {
  const list = models(i.cmpSrc).filter(c => c.k === kindOf(i, k)), ser = [...new Set(list.map(c => c.ser))];
  let h = model(cur) && !list.some(c => c.m === cur) ? `<option selected>${esc(cur)}</option>` : '';
  for (const s of ser) h += `<optgroup label="${esc(s)}">` + list.filter(c => c.ser === s).map(c => `<option value="${c.m}"${c.m === cur ? ' selected' : ''}>${c.m}</option>`).join('') + '</optgroup>';
  return h;
};
function stageRo(i: Inputs, e: StageRes | undefined): string {
  if (!e) return '';
  const run = e.types.filter(x => x.ok && x.m > 0);
  const parts = run.map(x => [x.run ? `${x.run} × 50 ${t('u.hz')}` : '', x.nvr && x.f > 0 ? `${t('cm.vfd')} ${x.nvr} × ${num(x.f, 0)} ${t('u.hz')}` : ''].filter(Boolean).join(' + ') + (run.length > 1 ? ` (${x.model})` : ''));
  const bad = e.warn.length ? ' <span class="wr">⚠</span>' : '';
  return `${t('cm.run')}: ${parts.join(' + ') || '—'} · ${num(e.load * 100, 0)} %${bad}<br>η<sub>is</sub> ${num(e.eta, 3)} · t₂ ${run.map(x => num(x.T2, 0)).join(' / ') || '—'} °C · ${num(e.P / 1e3, 2)} ${t('u.kW')}`;
}
/** results of the last set selection of every suction line, with the flow they were made for */
export const APK: Partial<Record<StageKey, { m: number; v: AutoVar[]; ser: { ser: string; v: AutoVar | null }[] }>> = {};
export const APK_ALT = new Set<StageKey>(), APK_MAN = new Set<StageKey>();   // open "other variants" / "by hand" parts
const setText = (l: CmpType[]) => l.map(x => x.nf && x.nv ? `${x.nf + x.nv} × ${x.model} (${x.nv} ${t('ap.withvfd')})`
  : x.nf ? `${x.nf} × ${x.model}` : `${x.nv} × ${x.model} (${t('cm.vfd')})`).join(' + ');
/** selection settings of a suction line: its own ones, or the common minimum capacity */
export const autoSet = (i: Inputs, k: StageKey): AutoSet => i.auto?.[k] ? { ...AUTO_DEFAULT, ...i.auto[k] } : { ...AUTO_DEFAULT, mode: 'min', min: i.apMin ?? AUTO_DEFAULT.min };
/** series the selection takes for a suction line: its own ones, else the preferred ones of the manufacturer */
export const autoSer = (i: Inputs, k: StageKey): string[] | undefined => {
  const own = i.auto?.[k]?.ser; if (own?.length) return own;
  const p = i.serPref?.[i.cmpSrc]?.[kindOf(i, k)]; return p?.length ? p : undefined;
};
export const seriesOf = (i: Inputs, kind: 'S' | 'T') => [...new Set(models(i.cmpSrc).filter(c => c.k === kind).map(c => c.ser))];
/** the smallest capacity step of a set: one VFD compressor at the min frequency, else the smallest start / stop one */
function minStep(i: Inputs, e: StageRes): number {
  const ok = e.types.filter(x => x.ok && (x.nf > 0 || x.nv > 0));
  const v = ok.filter(x => x.nv > 0).map(x => x.m1 * i.fMin / 50), f = ok.filter(x => x.nf > 0).map(x => x.m1);
  const m = v.length ? Math.min(...v) : f.length ? Math.min(...f) : NaN;
  return e.mreq > 0 ? m / e.mreq * 100 : NaN;
}
const warnShort = (w: string) => t(w).replace('{s}: ', '').replace(/^./, c => c.toUpperCase());
function stageCard(i: Inputs, k: StageKey, e: StageRes | undefined): string {
  const types = i.cmp?.[k] ?? [], man = !!i.cmpMan?.[k], res = APK[k];
  const pref = autoSer(i, k);
  const otherSer = pref && types.some(x => { const c = model(x.model); return c && !pref.includes(c.ser); });
  let h = `<div class="cst"><div class="cst-h"><span class="dot ${CLS[k]}"></span>${esc(stageName(i, k))}<span class="apk-tag${man ? ' man' : ''}">${t(man ? 'ap.man' : 'ap.auto')}</span></div>`;
  h += `<p class="apk-set">${types.length ? esc(setText(types.filter(x => x.nf + x.nv > 0))) : '—'}</p>`;
  if (e) {
    const mp = minStep(i, e), ap = autoSet(i, k);
    const bad = e.warn.filter(w => w !== 'cw.poly');
    const st = bad.length ? `<span class="wr"><i aria-hidden="true">⚠</i> ${esc(warnShort(bad[0]))}</span>`
      : ap.mode === 'min' && mp > ap.min + 0.5 ? `<span class="wr"><i aria-hidden="true">⚠</i> ${t('ap.minover').replace('{m}', num(ap.min, 0))}</span>`
      : `<span class="okx nw">✓ ${t('ap.okst')}</span>`;
    h += `<p class="ro apk-m">${num(e.P / 1e3, 2)} ${t('u.kW')} · η<sub>is</sub> ${num(e.eta, 3)} · ${t('ap.minv')} ${num(mp, 0)} % · ${st}</p>`;
    if (otherSer) h += `<p class="ro wr">${t('ap.other')}</p>`;
    if (!man && res && !res.v.length) h += `<p class="ro wr">${t(autoSet(i, k).mode === 'n' ? 'ap.none' : 'ap.nonemin')}</p>`;
  }
  h += `<p class="apk-links"><button type="button" class="lnk" data-apkalt="${k}" aria-expanded="${APK_ALT.has(k)}">${t('ap.alt')}</button> · <button type="button" class="lnk" data-apkman="${k}" aria-expanded="${APK_MAN.has(k)}">${t('ap.edit')}</button>`
    + (man ? ` · <button type="button" class="lnk" data-apkauto="${k}">${t('ap.back')}</button>` : '') + '</p>';
  if (APK_ALT.has(k)) {
    if (!res || !e || Math.abs(res.m / e.mreq - 1) > 0.03) h += `<p class="ro">${t('ap.stale')} <button type="button" class="lnk" data-apk="${k}">${t('ap.go')}</button></p>`;
    else {
      const cur = JSON.stringify(types), sp = res.ser.filter(x => x.v).map(x => x.v!.P), best = sp.length ? Math.min(...sp) : res.v[0]?.P;
      if (res.ser.length) h += `<p class="ro apk-sh">${t('ap.bysers')}</p><ul class="apk-l ser">` + res.ser.map(x => `<li><b>${esc(x.ser)}</b> `
        + (x.v ? `<span>${num(x.v.P / 1e3, 2)} ${t('u.kW')}${best ? ` (${x.v.P > best * 1.0005 ? '+' + num((x.v.P / best - 1) * 100, 1) + ' %' : t('ap.best')})` : ''}</span>`
          + (JSON.stringify(x.v.types) === cur ? ` · <b>${t('ap.cur')}</b>` : ` · <button type="button" class="lnk" data-apkuse="${k}:s${res.ser.indexOf(x)}">${t('ap.use')}</button>`)
          : `<span class="wr">${t('ap.noser')}</span>`) + '</li>').join('') + '</ul>';
      if (!res.v.length) h += `<p class="ro wr">${t(autoSet(i, k).mode === 'n' ? 'ap.none' : 'ap.nonemin')}</p>`;
      else {
        if (res.v[0].relaxed) h += `<p class="ro wr">${t('ap.relaxed')}</p>`;
        h += `<p class="ro apk-sh">${t('ap.top')}</p><ol class="apk-l">` + res.v.map((v, n) => `<li><span>${esc(setText(v.types))}</span><small>${num(v.P / 1e3, 2)} ${t('u.kW')} · η<sub>is</sub> ${num(v.res.eta, 3)} · ${t('ap.minv')} ${num(v.minPct, 0)} %`
          + (v.gap ? ` · <b class="wr" title="${t('ap.gapt')}">${t('ap.gap')}</b>` : '')
          + (JSON.stringify(v.types) === cur ? ` · <b>${t('ap.cur')}</b>` : ` · <button type="button" class="lnk" data-apkuse="${k}:${n}">${t('ap.use')}</button>`) + '</small></li>').join('') + '</ol>';
      }
    }
  }
  if (APK_MAN.has(k)) {
    const a = autoSet(i, k), own = !!i.auto?.[k];
    h += `<div class="apk-man"><table class="ct"><thead><tr><th>${t('cm.model')}</th><th>${t('cm.nf')}</th><th>${t('cm.nv')}</th><th></th></tr></thead><tbody>`
      + types.map((x, n) => `<tr><td><select data-cmpm="${k}:${n}" aria-label="${esc(stageName(i, k))}: ${t('cm.model')}">${modelOptions(i, k, x.model)}</select></td>`
        + `<td><input type="number" class="ni" min="0" max="12" step="1" value="${x.nf}" data-cmpf="${k}:${n}" aria-label="${t('cm.nf')}"></td>`
        + `<td><input type="number" class="ni" min="0" max="12" step="1" value="${x.nv}" data-cmpv="${k}:${n}" aria-label="${t('cm.nv')}"></td>`
        + `<td><button type="button" class="xb" data-cmpdel="${k}:${n}" title="${t('cm.del')}" aria-label="${t('cm.del')}">×</button></td></tr>`).join('')
      + '</tbody></table>'
      + (types.length < MAX_TYPES ? `<button type="button" class="addb" data-cmpadd="${k}">+ ${t('cm.add')} (${types.length} / ${MAX_TYPES})</button>` : '')
      + `<p class="ro">${stageRo(i, e)}</p>`
      + `<p class="ro apk-sh">${t('ap.own')}</p>`
      + `<div class="seg sm">${(['min', 'n'] as const).map(m => `<button type="button" data-apkmode="${k}:${m}" aria-pressed="${own && a.mode === m}">${t('ap.' + m)}</button>`).join('')}</div>`;
    if (own) {
      h += `<div class="apk-f">` + (a.mode === 'n'
        ? `<label>${t('cm.nf')}<input type="number" class="ni" min="0" max="12" step="1" value="${a.nf}" data-apkf="${k}:nf"></label><label>${t('cm.nv')}<input type="number" class="ni" min="0" max="3" step="1" value="${a.nv}" data-apkf="${k}:nv"></label>`
        : `<label>${t('ap.minl')}<span class="apk-in"><input type="number" class="ni" min="5" max="100" step="1" value="${a.min}" data-apkf="${k}:min"><span class="un">%</span></span></label>`) + '</div>';
      const sers = seriesOf(i, kindOf(i, k));
      if (sers.length > 1) h += `<div class="chips">${sers.map(sr => `<label class="chip"><input type="checkbox" data-apkser="${k}" value="${esc(sr)}"${!a.ser?.length || a.ser.includes(sr) ? ' checked' : ''}>${esc(sr)}</label>`).join('')}</div>`;
      h += `<p class="apk-links"><button type="button" class="apkgo" data-apk="${k}">${t('ap.gostage')}</button> <button type="button" class="lnk" data-apkreset="${k}">${t('ap.reset')}</button></p>`;
    } else h += `<p class="ro">${t('ap.common')}</p>`;
    h += '</div>';
  }
  return h + '</div>';
}
export function cmpBox(i: Inputs, r: Result): string {
  if (i.cmpSrc === 'eta') return '';
  let h = `<p class="ro">${t('cm.src')}: <b>${esc(srcName(i.cmpSrc))}</b> · ${t('cm.vfd')} ${num(i.fMin, 0)}…${num(i.fMax, 0)} ${t('u.hz')}</p>`
    + `<div class="apk-top"><label>${t('ap.minall')}<span class="apk-in"><input type="number" class="ni" min="5" max="100" step="1" value="${i.apMin ?? AUTO_DEFAULT.min}" data-apmin="1"><span class="un">%</span></span></label>`
    + `<button type="button" class="apkgo big" data-apkall="1">${t('ap.goall')}</button></div>`;
  for (const k of stagesOf(i)) h += stageCard(i, k, r.ok ? r.cmp.find(x => x.key === k) : undefined);
  if (r.ok && r.cmp.length) h += `<p class="ro apk-sum">${t('cm.sum')}: <b>${num(r.cmp.reduce((s, e) => s + e.P, 0) / 1e3, 2)} ${t('u.kW')}</b> · EER ${num(r.EER, 2)}</p>`;
  return h;
}

// ---------- settings tab
export function tabSet(i: Inputs): string {
  const opts = CMP_SRC.map(s => `<div class="srcrow"><label class="srcopt${CMP_HAS[s] ? '' : ' off'}"><input type="radio" name="cmpsrc" data-cmpsrc="${esc(s)}"${i.cmpSrc === s ? ' checked' : ''}${CMP_HAS[s] ? '' : ' disabled'}>`
    + `<span><b>${esc(srcName(s))}</b><small>${esc(srcDesc(s))}</small>${CMP_SRC_NOTE[s] ? `<small class="srcnote">${t('set.from')}: ${esc(CMP_SRC_NOTE[s]!)}</small>` : ''}</span></label>`
    + (s === 'eta' ? '' : `<button type="button" class="lnk srcdel" data-cmpdel="${esc(s)}" title="${t('set.del')}" aria-label="${t('set.del')}: ${esc(srcName(s))}">×</button>`) + '</div>').join('');
  // the compressor models are not part of this page: the user loads a file of them; it is kept in this browser only
  const load = `<div class="srcload"><button type="button" class="apkgo" id="btn-cmpload">${t('set.load')}</button>`
    + `<input type="file" id="file-cmp" accept=".json,application/json" multiple hidden>`
    + (CMP_SRC.length > 1 ? ` <button type="button" class="lnk" id="btn-cmpclear">${t('set.clear')}</button>` : '')
    + `${info(t('set.loadn'))}<span class="srcmsg" id="cmp-msg" role="status">${esc(loadMsg)}</span></div>`;
  const sp = i.cmpSrc === 'eta' ? '' : `<h3>${t('set.ser')}: ${esc(srcName(i.cmpSrc))}${info(t('set.sern'))}</h3>`
    + (['S', 'T'] as const).map(kind => { const sers = seriesOf(i, kind); if (!sers.length) return ''; const pref = i.serPref?.[i.cmpSrc]?.[kind];
      return `<div class="serrow"><span>${t('set.ser' + kind)}</span><div class="chips">${sers.map(sr => `<label class="chip"><input type="checkbox" data-serpref="${kind}" value="${esc(sr)}"${!pref?.length || pref.includes(sr) ? ' checked' : ''}>${esc(sr)}</label>`).join('')}</div></div>`; }).join('');
  return `<div class="setp"><h3>${t('set.cmp')}${info(t('set.cmpn'))}</h3><div class="srcs">${opts}</div>${load}${sp}`
    + `<h3>${t('set.mod')}</h3><div class="srcs">${(['poly', 'phys'] as const).map(m => `<label class="srcopt"><input type="radio" name="cmpphys" data-cmpphys="${m}"${(i.cmpPhys ?? 'poly') === m ? ' checked' : ''}><span><b>${t('set.mod.' + m)}</b><small>${t('set.modd.' + m)}</small></span></label>`).join('')}</div>`
    + `<h3>${t('set.vfd')}</h3><div class="fld"><label for="set-fMin">${t('set.fmin')}</label><input type="number" id="set-fMin" data-fset="fMin" min="10" max="50" step="1" value="${i.fMin}"><span class="un">${t('u.hz')}</span></div>`
    + `<div class="fld"><label for="set-fMax">${t('set.fmax')}</label><input type="number" id="set-fMax" data-fset="fMax" min="50" max="90" step="1" value="${i.fMax}"><span class="un">${t('u.hz')}</span></div>`
    + infoRow(t('set.data')) + '</div>';
}
/** result of the last file load, shown under the button */
let loadMsg = '';
export const setLoadMsg = (m: string) => { loadMsg = m; };

// ---------- compressors tab
function envSvg(i: Inputs, k: StageKey, e: StageRes): { cap: string; ok: boolean; svg: string } | null {
  const first = e.types.find(x => x.ok); if (!first) return null;
  const c0 = model(first.model)!, pAx = c0.env.ax === 'p';
  const polys = [...new Map(e.types.filter(x => x.ok).map(x => [x.model, model(x.model)!] as [string, CmpModel])).values()];
  const pts = polys.flatMap(c => c.env.poly);
  const xs = pts.map(p => p[0]).concat(first.envX), ys = pts.map(p => p[1]).concat(first.envY);
  const st = pAx ? 5 : 10, sty = pAx || c0.env.ax === 'tp' ? 20 : 10;
  const x0 = Math.floor(Math.min(...xs) / st) * st, x1 = Math.ceil(Math.max(...xs) / st) * st, y0 = Math.floor(Math.min(...ys) / sty) * sty, y1 = Math.ceil(Math.max(...ys) / sty) * sty;
  const W = 440, H = 270, L = 46, R = 12, T = 12, B = 34;
  const sx = (v: number) => L + (v - x0) / (x1 - x0) * (W - L - R), sy = (v: number) => T + (y1 - v) / (y1 - y0) * (H - T - B);
  let g = '';
  for (let v = x0; v <= x1 + 1e-9; v += st) g += `<line class="eg" x1="${sx(v)}" x2="${sx(v)}" y1="${T}" y2="${H - B}"/><text class="et" x="${sx(v)}" y="${H - B + 14}" text-anchor="middle">${v}</text>`;
  for (let v = y0; v <= y1 + 1e-9; v += sty) g += `<line class="eg" x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}"/><text class="et" x="${L - 5}" y="${sy(v) + 3.5}" text-anchor="end">${v}</text>`;
  const dash = ['', '7 4', '2 3'];
  const env = polys.map((c, n) => `<path class="ep" fill="${n ? 'none' : 'var(--envfill)'}" d="M${c.env.poly.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join('L')}Z"${dash[n] ? ` stroke-dasharray="${dash[n]}"` : ''}/>`).join('');
  const leg = polys.map((c, n) => `<line class="ep" x1="${W - R - 150}" x2="${W - R - 126}" y1="${T + 12 + n * 15}" y2="${T + 12 + n * 15}"${dash[n] ? ` stroke-dasharray="${dash[n]}"` : ''}/><text class="et" x="${W - R - 120}" y="${T + 16 + n * 15}">${c.m}${c.env.mot ? ' · ' + c.env.mot : ''}</text>`).join('');
  const ok = e.types.filter(x => x.ok).every(x => x.inEnv);
  const tp = c0.env.ax === 'tp';
  const lab = pAx ? `${num(first.envX, 1)} / ${num(first.envY, 1)} ${t('u.bar')}` : tp ? `${num(first.envX, 1)} °C / ${num(first.envY, 1)} ${t('u.bar')}` : `${num(first.envX, 1)} / ${num(first.envY, 1)} °C`;
  return { cap: stageName(i, k), ok, svg: `<svg xmlns="http://www.w3.org/2000/svg" class="env" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${g}${env}${leg}<circle class="${CLS[k]}" cx="${sx(first.envX)}" cy="${sy(first.envY)}" r="5" fill="currentColor"/>`
    + `<text class="el" x="${sx(first.envX) + 8}" y="${sy(first.envY) - 7}">${lab}</text>`
    + `<text class="et" x="${(L + W - R) / 2}" y="${H - 3}" text-anchor="middle">${pAx ? 'p₀, ' + t('u.bar') : 't₀, °C'}</text>`
    + `<text class="et" transform="translate(11 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${pAx || tp ? 'p<tspan baseline-shift="sub" font-size="8">к</tspan>, ' + t('u.bar') : 't<tspan baseline-shift="sub" font-size="8">к</tspan>, °C'}</text></svg>` };
}
function envChart(i: Inputs, k: StageKey, e: StageRes): string {
  const c = envSvg(i, k, e); if (!c) return '';
  return `<figure class="envf"><figcaption><span class="dot ${CLS[k]}"></span>${esc(c.cap)} <span class="${c.ok ? 'ok' : 'wr'}">${c.ok ? '✓' : '⚠ ' + t('cm.outenv')}</span></figcaption>${c.svg.replace(/ width="\d+" height="\d+"/, ' width="100%"')}</figure>`;
}
/** compressors for the report: the table and the limits charts */
export function cmpReport(i: Inputs, r: Result): { head: string[]; rows: (string | number)[][]; charts: { cap: string; ok: boolean; svg: string }[]; inputs: string[] } | null {
  if (i.cmpSrc === 'eta' || !r.cmp.length) return null;
  const inputs = [`${t('set.cmp')}: ${srcName(i.cmpSrc)} · ${t('set.mod.' + (i.cmpPhys ?? 'poly'))} · ${t('cm.vfd')} ${num(i.fMin, 0)}…${num(i.fMax, 0)} ${t('u.hz')}`,
    ...stagesOf(i).map(k => `${stageName(i, k)}: ` + ((i.cmp[k] ?? []).map(x => `${x.model} (${x.nf} + ${x.nv} ${t('cm.vfd')})`).join(', ') || '—'))];
  return { head: CMP_HEAD(), rows: cmpRows(i, r), charts: r.cmp.map(e => envSvg(i, e.key, e)).filter((x): x is { cap: string; ok: boolean; svg: string } => !!x), inputs };
}
/** rows of the compressor table: stage, model, start / stop + VFD, required flow, one unit at 50 Hz, load,
 *  operation, efficiency, power, discharge temperature, limits */
export function cmpRows(i: Inputs, r: Result): (string | number)[][] {
  const rows: (string | number)[][] = [];
  for (const e of r.cmp) e.types.forEach((x, n) => rows.push([n === 0 ? stageName(i, e.key) : '', x.model, `${x.nf} + ${x.nv}`, n === 0 ? e.mreq * 3600 : '', x.ok ? x.m1 * 3600 : '',
    n === 0 ? e.load * 100 : '', !x.ok ? '—' : [x.run ? `${x.run} × 50` : '', x.nvr && x.f > 0 ? `${x.nvr} × ${num(x.f, 1)}` : ''].filter(Boolean).join(' + ') || '0',
    x.ok ? x.eta : '', x.ok ? x.P / 1e3 : '', x.ok ? x.T2 : '', !x.ok ? t('cm.nopoly') : x.inEnv ? (x.inPoly ? t('cm.inenv') : t('cm.extrap')) : t('cm.outenv')]));
  return rows;
}
export const CMP_HEAD = () => [t('cm.stage'), t('cm.model'), t('cm.nfv'), `G ${t('cm.req')}, ${t('u.kgh')}`, `G 1 × 50 ${t('u.hz')}, ${t('u.kgh')}`, `${t('cm.load')}, %`, `${t('cm.op')}, ${t('u.hz')}`, 'ηis', `N, ${t('u.kW')}`, 't₂, °C', t('cm.env')];
export function tabCmp(i: Inputs, r: Result): string {
  if (i.cmpSrc === 'eta') return `<p class="msg">${t('cm.off')}</p>`;
  if (!r.cmp.length) return `<p class="msg">${t('cm.none')}</p>`;
  const dec = [0, 0, 0, 0, 0, 0, 0, 3, 2, 0, 0];
  const head = CMP_HEAD(), numc = [3, 4, 5, 7, 8, 9];
  const body = cmpRows(i, r).map(row => '<tr>' + row.map((c, n) => n === 0 ? `<th scope="row">${esc(String(c))}</th>` : `<td${typeof c === 'number' ? ' class="n"' : ''}>${typeof c === 'number' ? num(c, dec[n]) : esc(String(c))}</td>`).join('') + '</tr>').join('');
  const P = r.cmp.reduce((s, e) => s + e.P, 0);
  return `<div class="tw"><table class="pts cmpt"><thead><tr>${head.map((h, n) => `<th${numc.includes(n) ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
    + `<p class="foot">${t('cm.sum')}: ${num(P / 1e3, 2)} ${t('u.kW')} · EER ${num(r.EER, 2)} ${info(t('cm.note'))}</p>`
    + `<div class="envs">${r.cmp.map(e => envChart(i, e.key, e)).join('')}</div>`;
}
