// Interface language: Ukrainian and English, both texts stand side by side in the code.
export type Lang = 'uk' | 'en';
let lang: Lang = 'uk';
export const setLang = (l: Lang) => { lang = l; };
export const getLang = () => lang;
export const L = (uk: string, en: string) => (lang === 'uk' ? uk : en);
/** number with the decimal separator of the language and a true minus sign */
export function num(v: number, d = 2): string {
  if (!Number.isFinite(v)) return '—';
  const s = v.toFixed(d);
  return (lang === 'uk' ? s.replace('.', ',') : s).replace(/^-(?=\d)/, '−').replace(/^−(0[.,]?0*)$/, '$1');
}
