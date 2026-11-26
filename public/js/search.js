import { el, icon, moon, STATUS_WORDS } from './dom.js';
import { api } from './api.js';
import { coverEl } from './parts.js';
import { session } from './session.js';

// Search from anywhere: the button in the header (or "/") opens a window that finds releases (by
// title, style and lyrics), collections and playlists as you type. Arrows move, Enter opens,
// Escape closes. The lists are fetched once per opening, so it is quick and needs no server search.

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

let open = null;

export function openSearch() {
  if (open?.open) { open.querySelector('input')?.focus(); return; }
  // Closed a moment ago but not yet cleared away: clear it now, and open a new one.
  open?.remove();
  open = null;
  const opener = document.activeElement;
  // A plain text field (a "search" field clears itself on Escape, so Escape would need two presses).
  const input = el('input', { type: 'text', enterkeyhint: 'search', id: 'global-search', class: 'input lg', placeholder: 'Zoek een release, collectie of playlist', autocomplete: 'off', spellcheck: 'false',
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'search-results', 'aria-autocomplete': 'list', 'aria-label': 'Zoeken' });
  const list = el('ul', { id: 'search-results', class: 'search-results', role: 'listbox', 'aria-label': 'Resultaten' });
  const note = el('p', { class: 'small muted search-note', 'aria-live': 'polite' }, 'Laden…');
  const dlg = el('dialog', { class: 'dlg search-dlg', 'aria-label': 'Zoeken' },
    el('div', { class: 'search-bar' }, icon('search', 'sm'), input,
      el('button', { type: 'button', class: 'icon-btn plain', 'aria-label': 'Zoeken sluiten', onclick: () => dlg.close() }, icon('x', 'sm'))),
    note, list);
  open = dlg;
  let data = { releases: [], folders: [], playlists: [] };
  let items = [];
  let active = 0;

  const go = (href) => { dlg.close(); location.hash = href; };
  const paint = () => {
    for (const [i, li] of [...list.children].entries()) {
      li.setAttribute('aria-selected', String(i === active));
      if (i === active) { input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); }
    }
  };
  const draw = () => {
    const q = norm(input.value.trim());
    const words = q.split(/\s+/).filter(Boolean);
    const hit = (...fields) => words.every((w) => fields.some((f) => norm(f).includes(w)));
    const releases = data.releases.filter((r) => !q || hit(r.title, r.style, r.lyrics, r.folder_name))
      .map((r) => ({ href: `#/release/${r.id}`, title: r.title, kind: 'Release',
        // Say why it matched when the title does not show it.
        sub: q && !hit(r.title) ? (hit(r.style) ? `style: ${r.style.slice(0, 60)}` : hit(r.lyrics) ? 'in de lyrics' : r.folder_name || '') : [STATUS_WORDS[r.status], r.folder_name].filter(Boolean).join(' · '),
        lead: coverEl(r, 'xs'), r }));
    const folders = data.folders.filter((f) => q && hit(f.name, f.description)).map((f) => ({ href: `#/collectie/${f.id}`, title: f.name, kind: 'Collectie', sub: `${f.count} ${f.count === 1 ? 'release' : 'releases'}`, lead: el('span', { class: 'search-ic' }, icon('folder', 'sm')) }));
    const playlists = data.playlists.filter((p) => q && hit(p.name, p.description)).map((p) => ({ href: `#/playlist/${p.id}`, title: p.name, kind: 'Playlist', sub: `${p.count} ${p.count === 1 ? 'nummer' : 'nummers'}`, lead: el('span', { class: 'search-ic' }, icon('list-music', 'sm')) }));
    items = [...releases.slice(0, q ? 30 : 6), ...folders.slice(0, 8), ...playlists.slice(0, 8)];
    active = 0;
    list.replaceChildren(...items.map((it, i) => el('li', { id: `sr-${i}`, role: 'option', class: 'search-item', onclick: () => go(it.href), onpointermove: () => { if (active !== i) { active = i; paint(); } } },
      it.lead,
      el('span', { class: 'search-text' }, el('b', {}, it.title), el('span', { class: 'xs muted' }, it.r ? [moon(it.r.status, 'sm'), ' '] : null, it.sub)),
      el('span', { class: 'xs faint search-kind' }, it.kind))));
    const n = releases.length + folders.length + playlists.length;
    note.textContent = !q ? 'Nieuwste releases. Typ om te zoeken in titels, style, lyrics, collecties en playlists.' : n ? `${n} gevonden` : `Niets gevonden voor "${input.value.trim()}".`;
    paint();
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); active = (active + 1) % items.length; paint(); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); active = (active - 1 + items.length) % items.length; paint(); }
    else if (e.key === 'Enter' && items[active]) { e.preventDefault(); go(items[active].href); }
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  // Tab goes round between the field and the close button, never behind the window.
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const close = dlg.querySelector('.search-bar .icon-btn');
    e.preventDefault();
    (document.activeElement === input ? close : input).focus();
  });
  dlg.addEventListener('close', () => {
    dlg.remove();
    if (open === dlg) open = null;
    if (opener instanceof HTMLElement && opener.isConnected && !location.hash.startsWith('#/release') && !location.hash.startsWith('#/collectie') && !location.hash.startsWith('#/playlist/')) opener.focus();
  });
  document.body.append(dlg);
  dlg.showModal();
  input.focus();
  Promise.all([api('/releases'), api('/folders'), api('/playlists')])
    .then(([a, b, c]) => { data = { releases: a.releases, folders: b.folders, playlists: c.playlists }; draw(); })
    .catch((e) => { note.textContent = e.message; });
}

// "/" opens it, wherever you are, unless you are typing in a field.
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  // Typing in a field: no. (A field in a window that was just closed does not count.)
  if (e.target.closest?.('input, textarea, select, [contenteditable]') && !e.target.closest('dialog:not([open])')) return;
  if (!session.user) return; // signed out: nothing to search
  e.preventDefault();
  openSearch();
});
