// Drives Firefox (desktop, or Android with ANDROID=<package>) through geckodriver, with OneBag installed.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 4711;
const android = process.env.ANDROID;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, route, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}${route}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined, signal: AbortSignal.timeout(90_000) });
  const { value } = await res.json();
  if (!res.ok) throw new Error(`${route.split('/').slice(3).join('/')}: ${value?.error} ${value?.message}`);
  return value;
}

export async function launch(dist, { agree = true } = {}) {
  const driver = spawn(process.env.GECKODRIVER ?? 'geckodriver', ['--port', String(PORT), '--allow-system-access', ...(android ? ['--android-storage', 'app'] : [])], { stdio: ['ignore', 'inherit', 'inherit'] });
  process.on('exit', () => driver.kill());
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/status`).catch(() => null)); i += 1) await sleep(200);
  const options = {
    // REFUSE=1: the person says no when Firefox asks about contacting stores
    prefs: { 'xpinstall.signatures.required': false, 'extensions.webextOptionalPermissionPrompts': Boolean(process.env.REFUSE) },
    ...(android ? {
          androidPackage: android,
          // Mozilla's own switch for tests: starts without the welcome screens
          androidIntentArguments: ['-a', 'android.intent.action.VIEW', '-d', 'about:blank', '--ez', 'performancetest', 'true'],
        } : { args: ['-headless'] }),
  };
  const { sessionId, capabilities } = await call('POST', '/session', { capabilities: { alwaysMatch: { 'moz:firefoxOptions': options } } });
  const s = `/session/${sessionId}`;
  console.log('Firefox', capabilities.browserVersion, capabilities.platformName);
  await call('POST', `${s}/timeouts`, { script: 25000, pageLoad: 30000 });
  const before = await call('GET', `${s}/window/handles`);
  await call('POST', `${s}/moz/addon/install`, android ? { addon: fs.readFileSync(path.resolve(dist)).toString('base64'), temporary: true } : { path: path.resolve(dist), temporary: true });

  // One command at a time: which tab is in front is shared by all of them
  let line = Promise.resolve();
  const inTab = (handle, work) => {
    const run = line.then(async () => {
      await call('POST', `${s}/window`, { handle });
      return work();
    });
    line = run.catch(() => {});
    return run;
  };
  const reach = (url) => {
    const port = /^http:\/\/127\.0\.0\.1:(\d+)/.exec(url)?.[1];
    if (android && port) execFileSync('adb', ['reverse', `tcp:${port}`, `tcp:${port}`]);
  };
  const pageIn = (handle) => {
    const go = (work) => inTab(handle, work);
    return {
      handle,
      ev: async (js) => {
        const out = await go(() => call('POST', `${s}/execute/async`, { script: `const done = arguments[arguments.length - 1]; (async () => (${js}))().then((v) => done({ v }), (e) => done({ e: String(e?.message ?? e) }))`, args: [] }));
        if (out?.e !== undefined) throw new Error(out.e);
        return out?.v;
      },
      goto: async (to) => {
        reach(to);
        await go(() => call('POST', `${s}/url`, { url: to }));
        await sleep(1200);
      },
      back: async () => {
        await go(() => call('POST', `${s}/back`));
        await sleep(3000);
      },
      size: (width, height) => go(() => call('POST', `${s}/window/rect`, { width, height })),
      shot: async (file) => fs.writeFileSync(file, Buffer.from(await go(() => call('GET', `${s}/screenshot`)), 'base64')),
      close: () => go(() => call('DELETE', `${s}/window`)),
    };
  };
  const open = async (url) => {
    // From OneBag's own tab: the one used last may have been closed
    const page = pageIn((await inTab(first.handle, () => call('POST', `${s}/window/new`, { type: 'tab' }))).handle);
    if (url) await page.goto(url);
    return page;
  };
  // Firefox lets only the add-on itself open its pages, as OneBag does right after installing
  const newTab = async (before) => {
    for (let i = 0; i < 60; i += 1) {
      const handle = (await call('GET', `${s}/window/handles`)).find((h) => !before.includes(h));
      if (handle) return pageIn(handle);
      await sleep(250);
    }
    throw new Error('OneBag did not open its page');
  };
  const first = await newTab(before);
  await sleep(1500);
  const openExtension = async (file) => {
    const known = await call('GET', `${s}/window/handles`);
    await first.ev(`chrome.tabs.create({ url: chrome.runtime.getURL('${file}') }).then(() => true)`);
    const page = await newTab(known);
    await sleep(1500);
    return page;
  };
  if (agree) {
    // A real press: Firefox only asks its own question after one
    const [id] = await inTab(first.handle, async () => Object.values(await call('POST', `${s}/element`, { using: 'xpath', value: "//button[normalize-space()='Agree and start']" })));
    await inTab(first.handle, () => call('POST', `${s}/element/${id}/click`));
    await sleep(800);
  }
  return {
    open,
    openExtension,
    first,
    close: async () => {
      await call('DELETE', s).catch(() => {});
      driver.kill();
    },
  };
}
