// BiepBop (biepbop.nl) makes the video of a release, in a window of its own, in the admin's browser.
//
// This page opens BiepBop with ?studio=<this origin>#editor and the two talk with postMessage
// (protocol 1, the same as BiepBop's src/modules/studio-bridge.jsx). This page fetches the release's
// files from its own server and hands them over; BiepBop never talks to this server, and this server
// gets no new way in: the upload of the finished video goes through the normal API, with the admin's
// own session. Messages are only posted to, and only read from, the origin set in Instellingen.
//
//   Studio → BiepBop  dyc:ping · dyc:open { studio, release, audio, cover, project, template }
//   BiepBop → Studio  bb:hello · bb:opened · bb:refused · bb:result { releaseId, jobId, video, … }
//   Studio → BiepBop  dyc:progress { jobId, p } · dyc:saved { jobId } · dyc:error { jobId, message }

import { el, icon, toast } from './dom.js';
import { api, uploadInChunks } from './api.js';
import { session, isAdmin } from './session.js';

const PROTOCOL = 1;
const WINDOW_NAME = 'distantyouth-biepbop';
const STUDIO = { name: 'Distant Youth Studio' };

let win = null; // the BiepBop window (found again by its name after a reload of this page)
let pending = null; // { id, title }: the release to send as soon as BiepBop says hello
let pinger = 0;
const uploads = new Set(); // videos being saved right now (release:job), so one is never saved twice at once

export const biepbopOn = () => isAdmin() && Boolean(biepbopBase());

function biepbopBase() {
  try {
    const u = new URL(session.biepbopUrl || '');
    return u.protocol === 'https:' || (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) ? u : null;
  } catch {
    return null;
  }
}

// ---------- the dock: what the connection is doing, bottom right ----------

let dock = null;
function status(title, text, { progress = null, kind = '', done = false } = {}) {
  if (!dock) {
    dock = el('div', { class: 'bb-dock', role: 'status', 'aria-live': 'polite' });
    document.body.append(dock);
  }
  dock.className = `bb-dock ${kind}`;
  // (replaceChildren would print a null as "null": only the parts that are there)
  dock.replaceChildren(...[
    el('span', { class: 'bb-dock-icon', 'aria-hidden': 'true' }, icon(done ? 'circle-check' : kind === 'error' ? 'circle-alert' : 'clapperboard', 'sm')),
    el('div', { class: 'bb-dock-text' }, el('b', {}, title), el('span', { class: 'xs muted' }, text),
      progress === null ? null : el('div', { class: 'progress' }, el('i', { style: { width: `${Math.round(progress * 100)}%` } }))),
    win && !win.closed && !done ? el('button', { type: 'button', class: 'btn subtle sm', onclick: () => win?.focus() }, 'Naar BiepBop') : null,
    el('button', { type: 'button', class: 'icon-btn plain', 'aria-label': 'Sluiten', onclick: () => { dock?.remove(); dock = null; } }, icon('x', 'sm'))].filter(Boolean));
}

// ---------- opening a release ----------

/** Opens (or reuses) the BiepBop window and sends it this release. Call it from a click (pop-up blockers). */
export function openInBiepbop(release) {
  const base = biepbopBase();
  if (!base) {
    toast('Stel eerst het BiepBop-adres in bij Instellingen.', 'error');
    return;
  }
  // An open BiepBop window is used again: navigating it would throw away the work in it.
  const w = window.open('', WINDOW_NAME);
  if (!w) {
    toast('Je browser hield het BiepBop-venster tegen. Sta pop-ups toe voor deze site en probeer opnieuw.', 'error');
    return;
  }
  let blank = false;
  try {
    blank = w.location.href === 'about:blank'; // readable only while it is still ours: a new window
  } catch {
    blank = false; // BiepBop is in it already
  }
  if (blank) {
    const url = new URL(base.href);
    url.searchParams.set('studio', location.origin);
    url.hash = 'editor';
    w.location.href = url.href;
  }
  win = w;
  w.focus();
  pending = { id: release.id, title: release.title };
  status(release.title, 'BiepBop openen…');
  startPing();
}

function post(target, type, body = {}, transfer = []) {
  const base = biepbopBase();
  if (!base || !target || target.closed) return false;
  try {
    target.postMessage({ type, protocol: PROTOCOL, ...body }, base.origin, transfer);
    return true;
  } catch {
    return false;
  }
}

// Until BiepBop has loaded and the admin allowed the connection there, a ping gets no answer (a
// message to a page of another origin, such as the loading window, is simply not delivered).
function startPing() {
  clearInterval(pinger);
  const t0 = Date.now();
  let told = false;
  pinger = setInterval(() => {
    if (!pending || !win || win.closed) {
      clearInterval(pinger);
      if (pending && win?.closed) status(pending.title, 'Het BiepBop-venster is dicht.', { kind: 'error' });
      return;
    }
    if (!told && Date.now() - t0 > 4000) {
      told = true;
      status(pending.title, 'Wacht op BiepBop. Kies daar de eerste keer "Toestaan".');
    }
    if (Date.now() - t0 > 10 * 60 * 1000) {
      clearInterval(pinger);
      status(pending.title, 'BiepBop antwoordt niet. Probeer het opnieuw.', { kind: 'error' });
      pending = null;
      return;
    }
    post(win, 'dyc:ping');
  }, 700);
}

async function sendRelease(target, { id, title }) {
  status(title, 'Release naar BiepBop sturen…', { progress: 0 });
  try {
    const info = await api(`/releases/${id}/biepbop`);
    if (!info.audio_url) throw new Error('Deze release heeft geen audio.');
    const get = async (url, as) => {
      if (!url) return null;
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`Een bestand van de release kon niet worden geladen (${res.status}).`);
      return as === 'text' ? res.text() : as === 'blob' ? res.blob() : res.arrayBuffer();
    };
    const [audio, cover, project, template] = await Promise.all([
      get(info.audio_url),
      get(info.cover_url, 'blob'),
      get(info.project_url, 'text'),
      get(info.template?.project_url, 'text'),
    ]);
    const ok = post(target, 'dyc:open', {
      studio: { ...STUDIO, version: session.version },
      release: info.release,
      audio: { name: info.audio_url.endsWith('/mp3') ? 'audio.mp3' : 'master.wav', type: info.audio_url.endsWith('/mp3') ? 'audio/mpeg' : 'audio/wav', data: audio },
      cover,
      project,
      template: template ? { title: info.template.title, project: template } : null,
    }, [audio]);
    if (!ok) throw new Error('Het BiepBop-venster is dicht.');
    const how = project ? 'je eigen ontwerp van deze release' : template ? `het ontwerp van “${info.template.title}”` : 'een nieuw ontwerp';
    status(title, `Geopend in BiepBop met ${how}. Render daar je video: hij komt vanzelf hier terug.`);
  } catch (e) {
    status(title, e.message, { kind: 'error' });
  }
}

// ---------- what comes back ----------

async function saveResult(source, m) {
  const id = Number(m.releaseId);
  const jobId = typeof m.jobId === 'string' ? m.jobId.slice(0, 80) : '';
  const reply = (type, body) => post(source, type, { jobId, ...body });
  if (!Number.isInteger(id) || id < 1 || !jobId) return;
  const key = `${id}:${jobId}`; // (BiepBop counts its jobs from 1 again after a reload)
  if (uploads.has(key)) return;
  if (!(m.video instanceof Blob) || m.ext !== 'mp4' || !m.video.size) {
    reply('dyc:error', { message: 'De Studio bewaart alleen MP4-video\'s.' });
    return;
  }
  uploads.add(key);
  let title = `release ${id}`;
  try {
    title = (await api(`/releases/${id}`)).release.title;
    const total = m.video.size + (typeof m.project === 'string' ? m.project.length : 0);
    const show = (p) => {
      status(title, `Video opslaan… ${Math.round(p * 100)}%`, { progress: p });
      reply('dyc:progress', { p });
    };
    show(0);
    const video = await uploadInChunks(new File([m.video], `${title}.mp4`, { type: 'video/mp4' }), session.uploadChunk, (p) => show((p * m.video.size) / total));
    let project = null;
    if (typeof m.project === 'string' && m.project.startsWith('{"app":"biepbop"')) {
      const f = new File([m.project], 'biepbop.json', { type: 'application/json' });
      project = await uploadInChunks(f, session.uploadChunk, (p) => show((m.video.size + p * f.size) / total));
    }
    await api(`/releases/${id}/biepbop`, {
      method: 'POST',
      body: { video_upload: video, project_upload: project, chapters: typeof m.chapters === 'string' ? m.chapters : '', lrc: typeof m.lrc === 'string' ? m.lrc : '' },
    });
    reply('dyc:saved', {});
    status(title, m.chapters ? 'Video, ontwerp en hoofdstukken opgeslagen.' : 'Video en ontwerp opgeslagen.', { done: true, kind: 'done' });
    toast(`Video van “${title}” opgeslagen`);
    // the release page, the YouTube-kit and the list show it at once; a form being filled in is left alone
    if (/^#\/(release\/\d+(\/youtube)?)?(\?.*)?$/.test(location.hash || '#/')) window.dispatchEvent(new CustomEvent('dyc:reload'));
  } catch (e) {
    reply('dyc:error', { message: e.message });
    status(title, `Opslaan mislukt: ${e.message}`, { kind: 'error' });
  } finally {
    uploads.delete(key);
  }
}

window.addEventListener('message', (e) => {
  const base = biepbopBase();
  if (!base || e.origin !== base.origin || !isAdmin()) return;
  const m = e.data;
  if (!m || typeof m !== 'object' || m.protocol !== PROTOCOL || typeof m.type !== 'string' || !e.source) return;
  if (m.type === 'bb:hello') {
    if (!win || win.closed) win = e.source;
    if (pending && e.source === win) {
      const p = pending;
      pending = null;
      clearInterval(pinger);
      sendRelease(e.source, p);
    }
  } else if (m.type === 'bb:refused') {
    status('BiepBop', m.reason === 'load' ? 'BiepBop kon deze release niet openen.' : 'BiepBop nam de release niet aan.', { kind: 'error' });
  } else if (m.type === 'bb:result') {
    // also after a reload of this page: the origin is BiepBop's, the admin is signed in
    saveResult(e.source, m);
  }
});
