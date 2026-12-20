/* Shared UI pieces for the Vynoriq desktop apps: title bar, sidebar, welcome screen, toasts, dialogs, recent files. */
import { icon } from './icons';
export { icon };

export const E = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface NavItem { key: string; label: string; icon: string; pro?: boolean; disabled?: boolean }
export interface NavSection { title: string; items: NavItem[] }

export function titleBar(appName: string, logo: string, crumb: string, licence: { pro: boolean; trial: boolean; daysLeft?: number; edition: string }, offlineNote = 'This app never connects to the internet'): string {
  const pill = licence.trial ? `<span class="pill pro">${icon('sparkle', 13)} Pro trial · ${licence.daysLeft} days</span>` : licence.pro ? `<span class="pill pro">${icon('star', 13)} ${E(licence.edition)}</span>` : `<span class="pill">Free edition</span>`;
  return `<header class="tbar"><div class="appmark"><img src="${logo}" alt="">${E(appName)}</div>${crumb ? `<div class="crumb">${icon('chevron', 14)}<b>${E(crumb)}</b></div>` : ''}
  <span class="pill" title="${E(offlineNote)}"><span class="dotlive"></span>Offline</span>${pill}</header>`;
}

export function sidebar(sections: NavSection[], active: string, bottom: string): string {
  return `<aside class="side">${sections.map((s) => `<h5>${E(s.title)}</h5>${s.items.map((n) => `<button class="nv${active === n.key ? ' on' : ''}" data-v="${n.key}" ${n.disabled ? 'disabled' : ''}>${icon(n.icon)}${E(n.label)}${n.pro ? '<em>PRO</em>' : ''}</button>`).join('')}`).join('')}
  <div class="spacer"></div>${bottom}</aside>`;
}

export function pageHead(title: string, sub: string, actions = ''): string {
  return `<header class="top"><div><h1>${E(title)}</h1><p>${sub}</p></div><div class="acts">${actions}</div></header>`;
}

export function welcome(o: { eyebrow: string; title: string; lead: string; buttons: string; features: [string, string, string][]; logo: string; chips: [string, string, string][]; recent?: { name: string; when: string }[] }): string {
  return `<div class="welcome"><div><span class="eyebrow">${icon('wifiOff', 13)} ${E(o.eyebrow)}</span><h2>${o.title}</h2><p class="lead">${E(o.lead)}</p>
  <div class="row">${o.buttons}</div>
  <div class="feat">${o.features.map(([ic, b, s]) => `<div>${icon(ic, 20)}<span><b>${E(b)}</b>${E(s)}</span></div>`).join('')}</div>
  ${o.recent?.length ? `<div class="recent"><h5>Recent</h5>${o.recent.map((r, i) => `<button data-recent="${i}">${icon('file')}${E(r.name)}<small>${E(r.when)}</small></button>`).join('')}</div>` : ''}</div>
  <div class="art"><div class="glow"></div><div class="orbit"></div><img class="appicon" src="${o.logo}" alt="">
  ${o.chips.map(([ic, txt, pos]) => `<div class="chip" style="${pos}">${icon(ic, 15)}${E(txt)}</div>`).join('')}</div></div>`;
}

export function toast(msg: string, bad = false) {
  const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : '');
  t.innerHTML = `${icon(bad ? 'alert' : 'checkCircle')}<span></span>`; t.querySelector('span')!.textContent = msg; document.body.append(t);
  requestAnimationFrame(() => t.classList.add('in')); setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 300); }, bad ? 7000 : 3200);
}

/** Our own confirm dialog (replaces window.confirm). */
export function ask(title: string, message: string, ok = 'Continue', danger = false): Promise<boolean> {
  return new Promise((res) => {
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><h4>${icon(danger ? 'alert' : 'info', 20)}${E(title)}</h4><p>${E(message)}</p><div class="row"><button class="btn ghost" data-a="0">Cancel</button><button class="btn ${danger ? 'danger' : ''}" data-a="1">${E(ok)}</button></div></div>`;
    const done = (v: boolean) => { bg.remove(); document.removeEventListener('keydown', key); res(v); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') done(false); if (e.key === 'Enter') done(true); };
    bg.onclick = (e) => { const a = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null; if (a) done(a.dataset.a === '1'); else if (e.target === bg) done(false); };
    document.addEventListener('keydown', key); document.body.append(bg); (bg.querySelector('[data-a="1"]') as HTMLButtonElement).focus();
  });
}

/* recent files (names only; kept in this PC's app storage) */
export function recent(app: string) {
  const k = `vy-recent-${app}`;
  const list = (): { name: string; when: string }[] => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } };
  return { list, add: (name: string) => { const l = list().filter((x) => x.name !== name); l.unshift({ name, when: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) }); localStorage.setItem(k, JSON.stringify(l.slice(0, 5))); } };
}
