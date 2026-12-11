import { test, expect, type Page } from '@playwright/test';
import { AUTH, HAS_PASSWORDS, guard, apiAs } from './helpers';

// F10: a video made in BiepBop comes back into the release (public/js/biepbop.js).
// H1 uses a stand-in BiepBop on https://biepbop.test (answered by the test) that speaks protocol 1;
// H2 drives the real BiepBop when E2E_BIEPBOP_URL names one (e.g. its `vite preview` on
// http://localhost:4173/), rendering a real MP4 in the browser.

guard();
test.skip(!HAS_PASSWORDS, 'no test passwords');
test.use({ storageState: AUTH.admin });

/** A WAV of a few seconds: a click on every beat at 120 BPM over a hum. */
function wav(seconds = 6): Buffer {
  const sr = 22050, n = sr * seconds, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / sr, beat = t % 0.5;
    const x = 0.25 * Math.sin(2 * Math.PI * 110 * t) + (beat < 0.05 ? 0.7 * Math.sin(2 * Math.PI * 900 * t) * (1 - beat / 0.05) : 0);
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32000), 44 + i * 2);
  }
  return b;
}

async function newRelease(page: Page, title: string): Promise<number> {
  const res = await page.request.post('/api/releases', {
    headers: { 'X-Requested-With': 'dyc' },
    multipart: { title, style: 'melodic dubstep, 120 bpm', lyrics: '[Chorus]\nHold the light\nPaper boats', wav: { name: 'master.wav', mimeType: 'audio/wav', buffer: wav() } },
  });
  expect(res.status()).toBe(201);
  return (await res.json()).release.id;
}

async function setBiepbop(page: Page, url: string) {
  expect((await apiAs(page, 'PUT', '/settings', { biepbop_url: url })).ok()).toBe(true);
}

// The stand-in: says hello to the studio that opened it, keeps the release it gets in
// window.__got, and sends back a small "MP4" with a project, chapters and timed lyrics.
const STAND_IN = `<!doctype html><meta charset="utf-8"><title>BiepBop stand-in</title><p id="s">waiting</p>
<script>
const studio = new URLSearchParams(location.search).get('studio');
const say = (type, body, tr) => opener.postMessage({ type, protocol: 1, ...body }, studio, tr || []);
addEventListener('message', (e) => {
  if (e.origin !== studio || e.source !== opener) return;
  const m = e.data;
  if (m.type === 'dyc:ping') say('bb:hello', { app: 'biepbop', version: 'test' });
  if (m.type === 'dyc:open') {
    window.__got = { release: m.release, audio: m.audio.data.byteLength, cover: !!m.cover, project: m.project, template: m.template && m.template.title };
    say('bb:opened', { releaseId: m.release.id });
    const head = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    const video = new Blob([head, new Uint8Array(40000).fill(2)], { type: 'video/mp4' });
    const project = JSON.stringify({ app: 'biepbop', version: 4, name: m.release.title, layers: [{ id: 'lyr1', type: 'text', text: m.release.title, studioRole: 'title' }] });
    say('bb:result', { releaseId: m.release.id, jobId: 'exp1', video, ext: 'mp4', width: 1920, height: 1080, project,
      chapters: '0:00 Intro\\n0:20 Drop\\n1:05 Outro', lrc: '[00:01.00]Hold the light\\n[00:03.00]Paper boats\\n', name: m.release.title });
  }
  if (m.type === 'dyc:saved') document.getElementById('s').textContent = 'saved ' + m.jobId;
  if (m.type === 'dyc:error') document.getElementById('s').textContent = 'error ' + m.message;
});
say('bb:hello', { app: 'biepbop', version: 'test' });
</script>`;

test('F10-H1 "Video maken" hands the release to BiepBop and the video, design and chapters come back', async ({ page, context }) => {
  const title = `BiepBop Round ${Date.now()}`;
  await context.route('https://biepbop.test/**', (route) => route.fulfill({ contentType: 'text/html', body: STAND_IN }));
  await page.goto('/');
  const id = await newRelease(page, title);
  await setBiepbop(page, 'https://biepbop.test/');
  try {
    await page.goto(`/#/release/${id}`);
    await page.reload(); // the address comes with the session
    const [bb] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Video maken' }).click()]);
    expect(bb.url()).toBe(`https://biepbop.test/?studio=${encodeURIComponent(new URL(page.url()).origin)}#editor`);
    await expect(bb.locator('#s')).toHaveText('saved exp1', { timeout: 30_000 });
    const got = await bb.evaluate(() => (window as any).__got);
    expect(got).toMatchObject({ release: { id, title, artist: 'Distant Youth Co.', bpm: 120 }, cover: false, project: null });
    expect(got.audio).toBeGreaterThan(200_000);
    // the release page shows the video, the design, and the button now edits it
    await expect(page.getByRole('status').filter({ hasText: 'Video, ontwerp en hoofdstukken opgeslagen.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Video bijwerken' })).toBeVisible();
    await expect(page.getByText('Ontwerp in BiepBop')).toBeVisible();
    const rel = (await (await apiAs(page, 'GET', `/releases/${id}`)).json()).release;
    expect(rel).toMatchObject({ has: { video: true, project: true }, yt_chapters: '0:00 Intro\n0:20 Drop\n1:05 Outro', lyrics_lrc: '[00:01.00]Hold the light\n[00:03.00]Paper boats' });
    // the YouTube-kit shows the chapters and puts them in the description on request
    await page.goto(`/#/release/${id}/youtube`);
    await expect(page.getByRole('heading', { name: 'Hoofdstukken uit BiepBop' })).toBeVisible();
    await page.getByRole('button', { name: 'In beschrijving zetten' }).click();
    await expect(page.locator('#yt-desc')).toHaveValue(/⏱️ Chapters\n0:00 Intro\n0:20 Drop\n1:05 Outro/);
    // opened again, BiepBop gets the design it made
    await page.goto(`/#/release/${id}`);
    await bb.evaluate(() => { (window as any).__got = null; document.getElementById('s')!.textContent = 'waiting'; });
    await page.getByRole('button', { name: 'Video bijwerken' }).click();
    await expect(bb.locator('#s')).toHaveText('saved exp1', { timeout: 30_000 });
    expect((await bb.evaluate(() => (window as any).__got)).project).toContain('"studioRole":"title"');
  } finally {
    await setBiepbop(page, 'https://biepbop.nl/');
    await apiAs(page, 'DELETE', `/releases/${id}`);
  }
});

test('F10-N1 a message from another origin is ignored; the button is gone when the address is empty', async ({ page }) => {
  await page.goto('/');
  const id = await newRelease(page, `BiepBop Off ${Date.now()}`);
  try {
    await page.goto(`/#/release/${id}`);
    await page.evaluate((rid) => window.postMessage({ type: 'bb:result', protocol: 1, releaseId: rid, jobId: 'x', video: new Blob(['x']), ext: 'mp4' }, '*'), id);
    await page.waitForTimeout(800);
    expect((await (await apiAs(page, 'GET', `/releases/${id}`)).json()).release.has.video).toBe(false);
    await setBiepbop(page, '');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Video maken' })).toHaveCount(0);
  } finally {
    await setBiepbop(page, 'https://biepbop.nl/');
    await apiAs(page, 'DELETE', `/releases/${id}`);
  }
});

test('F10-H2 with the real BiepBop: allow, render an MP4, and it lands in the release', async ({ page, context }) => {
  const real = process.env.E2E_BIEPBOP_URL;
  test.skip(!real, 'set E2E_BIEPBOP_URL to a running BiepBop (e.g. http://localhost:4173/)');
  test.setTimeout(300_000);
  await page.goto('/');
  const id = await newRelease(page, `Real BiepBop ${Date.now()}`);
  await setBiepbop(page, real!);
  try {
    await page.goto(`/#/release/${id}`);
    await page.reload();
    // BiepBop in English, and without the save pickers (headless has no file dialog): the file stays in the app
    await context.addInitScript(() => {
      if (location.port !== '4173' && !location.hostname.includes('biepbop')) return;
      try { localStorage.setItem('bb_lang_user', 'en'); } catch { /* blocked */ }
      // @ts-ignore
      window.showSaveFilePicker = undefined; window.showDirectoryPicker = undefined;
    });
    const [bb] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Video maken' }).click()]);
    await expect(bb.getByRole('button', { name: /^(Export|Exporteren)$/ })).toBeVisible({ timeout: 60_000 });
    await bb.getByRole('dialog').getByRole('button', { name: /^(Allow|Toestaan)$/ }).click();
    await expect(bb.locator('.studio-bar')).toContainText('Distant Youth Studio', { timeout: 30_000 });
    await bb.waitForTimeout(1500);
    await bb.screenshot({ path: test.info().outputPath('biepbop-with-release.png') });
    await bb.getByRole('button', { name: /^(Export|Exporteren)$/ }).click();
    await bb.getByRole('button', { name: /^720p/ }).click();
    await bb.getByRole('button', { name: /^30 fps/ }).click();
    await bb.getByRole('button', { name: /^MP4/ }).first().click();
    await bb.getByRole('button', { name: /^(Render video|Video renderen)$/ }).click();
    await expect(page.locator('.bb-dock')).toContainText('opgeslagen', { timeout: 240_000 });
    await expect(bb.getByText(/In the studio app ✓|In de studio-app ✓/)).toBeVisible();
    const rel = (await (await apiAs(page, 'GET', `/releases/${id}`)).json()).release;
    expect(rel.has).toMatchObject({ video: true, project: true });
    const mp4 = await page.request.get(`/media/${id}/video`);
    expect((await mp4.body()).subarray(4, 8).toString()).toBe('ftyp');
    await page.screenshot({ path: test.info().outputPath('release-with-biepbop-video.png') });
  } finally {
    await setBiepbop(page, 'https://biepbop.nl/');
    await apiAs(page, 'DELETE', `/releases/${id}`);
  }
});
