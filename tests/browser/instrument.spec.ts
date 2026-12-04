import { devices, expect, test, type Page } from '@playwright/test';
import { transform } from 'esbuild';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { collectMaxWeb } from '../../scripts/collect-max-web.mjs';
import { startReceiver } from '../../max/receiver.mjs';

const visual = (page: Page) => page.locator('.visual');
const output = 'test-results/atlas-review';

async function open(page: Page) {
  await page.goto('/');
  await page.locator('#enter-fullscreen').click();
  await expect(page.locator('.graphic[data-renderer]')).toBeAttached();
}

async function euclidean(page: Page) {
  await page.locator('#lower-window .module-choice').click();
  await page.locator('#lower-module-options [data-kind="pulse"]').click();
  await expect(page.locator('#lower-window .module-choice')).toHaveText('Euclidean');
}

async function screenshot(page: Page, name: string) {
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: output + '/' + name + '.png', fullPage: name.startsWith('mobile-'), animations: 'disabled' });
}

async function noOverflow(page: Page) {
  const size = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(size[0]).toBeLessThanOrEqual(size[1] + 1);
}

test('photographs and plays the four main surfaces', async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.locator('.key').filter({ hasText: /^Dm$/ }).press('Space');
  await expect(page.locator('.graphic-chord')).toHaveText('Dm');
  await screenshot(page, browserName + '-atlas');

  await euclidean(page);
  await page.locator('.pulse .arp-toggle').click();
  await page.locator('#transport-toggle').click();
  await expect(page.locator('.pulse')).toHaveAttribute('data-step', /^\d+$/);
  const bass = page.locator('.pulse-layer').first().locator('output');
  await expect(bass).toHaveText('D3');
  await page.locator('#lower-window').getByRole('slider', { name: 'Октава' }).fill('1');
  await expect(bass).toHaveText('D4');
  await page.getByRole('button', { name: 'Мьют: Бас' }).click();
  await expect(page.getByRole('button', { name: 'Мьют: Бас' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.pulse .arp-toggle')).toHaveText('Stop');
  await screenshot(page, browserName + '-euclidean');
  await page.locator('#transport-toggle').click();
  await expect(page.locator('.pulse')).toHaveAttribute('data-step', '');
  await expect(visual(page)).toHaveAttribute('data-voices', '0');
  await page.locator('#lower-window .module-choice').click();
  await page.locator('#lower-module-options [data-kind="harp"]').click();
  await page.locator('#tab-routing').click();
  await expect(page.locator('.signal-route')).toHaveCount(2);
  await screenshot(page, browserName + '-routing');
  await page.locator('#tab-effects').click();
  await page.getByLabel('Тип фильтра', { exact: true }).selectOption('lowpass');
  await page.getByRole('slider', { name: 'Резонанс' }).fill('11');
  await page.locator('.filter-lfo summary').click();
  await page.getByLabel('Форма волны LFO').selectOption('triangle');
  await page.getByRole('slider', { name: 'Глубина' }).fill('900');
  await screenshot(page, browserName + '-filter');
  await page.locator('#fx-channel').selectOption('B');
  await expect(page.getByLabel('Тип фильтра', { exact: true })).toHaveValue('bypass');
  await page.getByLabel('Тип фильтра', { exact: true }).selectOption('highpass');
  await page.locator('#fx-channel').selectOption('A');
  await expect(page.getByLabel('Тип фильтра', { exact: true })).toHaveValue('lowpass');
  await expect(page.getByRole('slider', { name: 'Резонанс' })).toHaveValue('11');
  expect(errors).toEqual([]);
  await noOverflow(page);
});

test('full screen uses the whole instrument and has a visible exit', async ({ page }) => {
  await page.goto('/');
  const supported = await page.evaluate(() => Boolean(document.fullscreenEnabled));
  await page.locator('#enter-fullscreen').click();
  await expect(page.locator('#back-to-launcher')).toBeInViewport();
  await expect(page.locator('.visual button', { hasText: /На весь экран|Вынести проекцию/ })).toHaveCount(0);
  if (supported) {
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.tagName)).toBe('HTML');
    await page.evaluate(() => document.exitFullscreen());
    await expect(page.locator('.instrument')).toBeVisible();
    await expect(page.locator('#instrument-fullscreen')).toBeInViewport();
    await page.locator('#instrument-fullscreen').click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.tagName)).toBe('HTML');
  }
  await page.locator('.hold').click();
  await page.getByRole('button', { name: 'Dm', exact: true }).press('Space');
  await expect(page.locator('.key.held')).toHaveCount(1);
  await page.locator('#back-to-launcher').click();
  await expect(page.locator('#entry')).toBeVisible();
  await expect(page.locator('.instrument')).toBeHidden();
  await expect(visual(page)).toHaveAttribute('data-voices', '0');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
});

test('320px instrument switches modules without scrolling the page or releasing an upper chord', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
  await open(page);
  await page.locator('.hold').click();
  await page.getByRole('button', { name: 'Dm', exact: true }).press('Space');
  await expect(visual(page)).toHaveAttribute('data-voices', '4');
  await expect(page.locator('.chord-notes')).toHaveText('D3 F3 A3 D4');
  await expect(page.locator('.key.held')).toHaveCount(1);
  const string = (await page.locator('.string').first().boundingBox())!;
  await page.mouse.move(string.x + string.width / 2, string.y + string.height / 2);
  await page.mouse.down();
  await expect(visual(page)).toHaveAttribute('data-voices', '5');
  const picker = page.locator('.module-choice');
  await picker.press('Enter');
  const menu = page.locator('#lower-module-options');
  await expect(menu.locator('[aria-pressed="true"]')).toHaveText('Арфа');
  await menu.getByRole('button', { name: 'Арфа' }).press('ArrowDown');
  await menu.getByRole('button', { name: 'Арпеджиатор' }).press('Enter');
  await expect(picker).toHaveText('Арпеджиатор');
  await expect(picker).toBeFocused();
  await expect(menu).toBeHidden();
  await expect(visual(page)).toHaveAttribute('data-voices', '4');
  await page.mouse.up();
  await picker.click();
  await picker.press('Escape');
  await expect(menu).toBeHidden();
  await picker.click();
  await menu.getByRole('button', { name: 'Арфа' }).click();
  await expect(page.locator('.string').last()).toBeInViewport();
  await expect(page.locator('.key').last()).toBeInViewport();
  await expect(page.locator('#back-to-launcher')).toBeInViewport();
  await page.locator('#upper-window .module-parameters').click();
  await expect(page.locator('#upper-parameters')).toBeVisible();
  await page.locator('#upper-window .module-parameters').click();
  await expect(page.locator('#upper-parameters')).toBeHidden();
  await noOverflow(page);
  expect(await page.evaluate(() => [window.scrollY, document.documentElement.scrollHeight])).toEqual([0, 568]);
});

test('responsive iPhone and iPad surfaces retain touch controls', async ({ browser, browserName }) => {
  test.skip(browserName !== 'webkit');
  for (const [device, w, h] of [['iPhone 13', 390, 844], ['iPad (gen 7)', 810, 1080]] as const) {
    const { defaultBrowserType, ...options } = devices[device];
    const context = await browser.newContext(options);
    try {
      const page = await context.newPage();
      for (const [width, height] of [[w, h], [h, w]]) {
        await page.setViewportSize({ width, height });
        await open(page);
        if (width < 550) {
          await expect(visual(page)).toHaveAttribute('data-collapsed', '');
          await page.getByRole('button', { name: 'Развернуть Atlas' }).tap();
          await expect(page.locator('.graphic')).toBeVisible();
          await page.getByRole('button', { name: 'Свернуть Atlas' }).tap();
        }
        await page.locator('.key').filter({ hasText: /^Dm$/ }).tap();
        await expect(page.locator('.graphic-chord')).toHaveText('Dm');
        await page.locator('.string').nth(3).tap();
        await noOverflow(page);
        await page.locator('#back-to-launcher').click({ trial: true });
        await screenshot(page, 'mobile-atlas-' + width);
        await euclidean(page);
        await noOverflow(page);
        await screenshot(page, 'mobile-euclidean-' + width);
        await page.locator('#tab-routing').tap();
        await noOverflow(page);
        await page.locator('#tab-effects').tap();
        await page.getByLabel('Тип фильтра', { exact: true }).selectOption('lowpass');
        await noOverflow(page);
        await screenshot(page, 'mobile-filter-' + width);
      }
    } finally { await context.close(); }
  }
});

test('multitouch holds Atlas chords and harp voices independently', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium');
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page);
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  async function point(selector: string, id: number) {
    const box = (await page.locator(selector).first().boundingBox())!;
    return { id, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  const chord = await point('.key', 1);
  const string = await point('.string', 2);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [chord] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [chord, string] });
  await expect(visual(page)).toHaveAttribute('data-voices', '5');
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [chord, await point('.string:nth-child(5)', 2)] });
  await expect(page.locator('.string:nth-child(5)')).toHaveClass(/active/);
  await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect(visual(page)).toHaveAttribute('data-voices', '0');
});

test('Web MIDI routes change from shared to independent', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium');
  await page.addInitScript(() => {
    const packets: number[][] = [];
    Object.assign(window, { packets });
    const output = {
      id: 'midi-test', name: 'MIDI test', state: 'connected',
      send: (bytes: number[]) => packets.push([...bytes]),
    };
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      value: async () => Object.assign(new EventTarget(), {
        inputs: new Map(), outputs: new Map([[output.id, output]]),
      }),
    });
  });
  await open(page);
  await page.locator('#tab-routing').click();
  await page.locator('#midi-enable').click();
  await expect(page.locator('#lower-port')).toHaveValue('midi-test');
  await page.locator('#midi-routing [data-value="shared"]').click();
  await expect(page.locator('#midi-lower-route')).toBeHidden();
  await page.locator('.string').first().press('Space');
  await page.locator('#midi-routing [data-value="split"]').click();
  await expect(page.locator('#midi-lower-route')).toBeVisible();
  await page.locator('.string').first().press('Space');
  const bytes = await page.evaluate(() => (window as Window & { packets: number[][] }).packets);
  expect(bytes.map(packet => packet[0])).toEqual([0x90, 0x80, 0x91, 0x81]);
});

test('Max web assets serve Atlas and reconnect approved phones', async ({ page }) => {
  const temp = await mkdtemp(join(tmpdir(), 'atlas-max-'));
  const assets = await collectMaxWeb(resolve('dist'));
  const options = { assets, emit() {}, host: '127.0.0.1', pairingFile: join(temp, 'pairing') };
  let receiver = await startReceiver({ ...options, port: 0 });
  const url = new URL(receiver.urls[0]);
  try {
    await page.goto(url.href);
    await page.locator('#enter-fullscreen').click();
    await page.locator('#live-pair').click();
    await expect.poll(() => receiver.approvePairing()).toBe(true);
    await expect(page.locator('#live-start')).toBeHidden();
    await expect(page.locator('.graphic[data-renderer]')).toBeVisible();
    await page.locator('#tab-routing').click();
    await expect(page.locator('#lower-live-route')).toHaveText('Harp / Receiver');
    await page.locator('#midi-routing [data-value="shared"]').click();
    await expect(page.locator('#lower-live-route')).toHaveText('Chords / Server');
    const font = Object.keys(assets).find(path => path.endsWith('.woff2'))!;
    const fontResponse = await page.request.get(new URL(font, url).href);
    expect(fontResponse.headers()['content-type']).toBe('font/woff2');
    expect((await fontResponse.body()).subarray(0, 4).toString()).toBe('wOF2');
    await receiver.close();
    await expect(page.locator('#live-warning')).toBeVisible();
    receiver = await startReceiver({ ...options, port: Number(url.port) });
    await expect(page.locator('#live-warning')).toBeHidden();
    await expect(page.locator('#lower-live-route')).toHaveText('Chords / Server');
  } finally {
    await receiver.close().catch(() => {});
    await rm(temp, { force: true, recursive: true });
  }
});

test('audio graph filters the intended bands and modulates only the configured channel', async ({ page }) => {
  await page.goto('/');
  test.skip(!await page.evaluate(() => typeof OfflineAudioContext === 'function'));
  const script = await transform(await readFile('src/filter.ts', 'utf8'), {
    loader: 'ts', format: 'iife', globalName: 'FilterModule',
  });
  await page.addScriptTag({ content: script.code });
  const result = await page.evaluate(async () => {
    const { createFilter, FILTER_DEFAULTS } = (window as any).FilterModule;
    const context = new OfflineAudioContext(2, 48_000 * 2, 48_000);
    const stereo = context.createChannelMerger(2);
    stereo.connect(context.destination);
    for (let channel = 0; channel < 2; channel++) {
      const mix = context.createGain();
      const stage = createFilter(context, mix);
      stage.update({ ...FILTER_DEFAULTS, type: channel ? 'highpass' : 'lowpass', frequency: 800, rate: 1,
        depth: channel ? 0 : 1600 }, 120);
      stage.output.connect(stereo, 0, channel);
      for (const frequency of [120, 1700]) {
        const input = context.createOscillator();
        input.frequency.value = frequency;
        input.connect(mix);
        input.start();
      }
    }
    const audio = await context.startRendering();
    function magnitude(channel: number, hz: number, at: number) {
      const data = audio.getChannelData(channel);
      let cos = 0;
      let sin = 0;
      for (let i = 0; i < 2400; i++) {
        const sample = data[Math.round(at * 48000) + i];
        cos += sample * Math.cos(2 * Math.PI * hz * i / 48000);
        sin += sample * Math.sin(2 * Math.PI * hz * i / 48000);
      }
      return Math.hypot(cos, sin) / 1200;
    }
    return {
      dryLow: magnitude(1, 120, 0.2), dryHigh: magnitude(1, 1700, 0.2),
      dryLater: magnitude(1, 1700, 0.7),
      modLow: magnitude(0, 120, 0.2), modHigh: magnitude(0, 1700, 0.2), modLater: magnitude(0, 1700, 0.7),
    };
  });
  expect(result.dryLow).toBeLessThan(0.05);
  expect(result.dryHigh).toBeGreaterThan(0.85);
  expect(result.modLow).toBeGreaterThan(0.88);
  expect(Math.min(result.modHigh, result.modLater)).toBeLessThan(0.2);
  expect(Math.abs(result.dryHigh - result.dryLater)).toBeLessThan(0.01);
  expect(Math.abs(result.modHigh - result.modLater)).toBeGreaterThan(0.15);
});
