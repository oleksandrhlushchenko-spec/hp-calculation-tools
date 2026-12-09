// The explanations of the tabs: an "i" in a circle that shows the text while the pointer is on it, while it has the
// keyboard focus or after a tap (app.ts shows it in a floating box).
import { t } from './i18n';

/** the "i" button with the explanation (HTML) kept inside it */
export const info = (html: string) => `<button type="button" class="info" aria-label="${t('ui.info')}">i<span class="info-t" hidden>${html}</span></button>`;
/** the "i" on a line of its own (under a chart or a table without a title) */
export const infoRow = (html: string) => `<div class="infor">${info(html)}</div>`;
