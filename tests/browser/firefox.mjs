// Drives Firefox (desktop, or Android with ANDROID=<package>) through geckodriver, with OneBag installed.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.GECKODRIVER_PORT || 4711);
const android = process.env.ANDROID;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, route, body, timeoutMs = 90_000) {
  let res;
  let payload;
  try {
    res = await fetch(`http://127.0.0.1:${PORT}${route}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    payload = await res.json();
  } catch (err) {
    if (
      err?.name === 'TimeoutError' ||
      err?.name === 'AbortError' ||
      err?.cause?.name === 'HeadersTimeoutError' ||
      err?.cause?.name === 'BodyTimeoutError'
    ) {
      throw new Error(`${method} ${route} timed out after ${timeoutMs}ms`, { cause: err });
    }
    throw err;
  }
  const { value } = payload ?? {};
  if (!res.ok) {
    const label = route.split('/').slice(3).join('/') || route;
    throw new Error(`${label}: ${value?.error} ${value?.message}`);
  }
  return value;
}

export async function launch(dist, { agree = true } = {}) {
  const driver = spawn(
    process.env.GECKODRIVER ?? 'geckodriver',
    ['--port', String(PORT), '--allow-system-access', ...(android ? ['--android-storage', 'app'] : [])],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
  let spawnError = null;
  driver.on('error', (err) => {
    spawnError = err;
  });

  let killTimer = null;
  const isRunning = () => driver.exitCode === null && driver.signalCode === null;
  const killDriver = (force = false) => {
    if (force && killTimer) {
      clearTimeout(killTimer);
      killTimer = null;
    }
    if (!isRunning()) {
      driver.unref?.();
      return;
    }
    try {
      driver.kill(force ? 'SIGKILL' : 'SIGTERM');
    } catch {}
    if (!force && !killTimer) {
      killTimer = setTimeout(() => {
        killTimer = null;
        if (isRunning()) {
          try {
            driver.kill('SIGKILL');
          } catch {}
        }
      }, 2000);
      killTimer.unref?.();
    }
    driver.unref?.();
  };
  driver.once('exit', () => {
    if (killTimer) {
      clearTimeout(killTimer);
      killTimer = null;
    }
  });

  const onExit = () => killDriver(true);
  const onSigInt = () => {
    killDriver(true);
    process.exit(130);
  };
  const onSigTerm = () => {
    killDriver(true);
    process.exit(143);
  };
  process.on('exit', onExit);
  process.once('SIGINT', onSigInt);
  process.once('SIGTERM', onSigTerm);

  const shutdownDriver = async () => {
    try {
      if (!isRunning()) {
        driver.unref?.();
        return;
      }
      await new Promise((resolve) => {
        const done = () => {
          clearTimeout(t);
          driver.off('exit', done);
          resolve();
        };
        const t = setTimeout(() => {
          killDriver(true);
          done();
        }, 2000);
        driver.once('exit', done);
        killDriver(false);
      });
      driver.unref?.();
    } finally {
      process.off('exit', onExit);
      process.off('SIGINT', onSigInt);
      process.off('SIGTERM', onSigTerm);
    }
  };

  let sessionRoute = null;
  try {
    let ready = false;
    for (let i = 0; i < 50; i += 1) {
      if (spawnError) throw spawnError;
      if (!isRunning()) break;
      const res = await fetch(`http://127.0.0.1:${PORT}/status`).catch(() => null);
      if (res?.ok) {
        ready = true;
        break;
      }
      await sleep(200);
    }
    if (!ready) throw spawnError ?? new Error(`geckodriver did not become ready on port ${PORT}`);

    const startupTimeout = android ? 120_000 : 90_000;
    const options = {
      // REFUSE=1: the person says no when Firefox asks about contacting stores
      prefs: { 'xpinstall.signatures.required': false, 'extensions.webextOptionalPermissionPrompts': Boolean(process.env.REFUSE) },
      ...(android
        ? {
            androidPackage: android,
            // Mozilla's own switch for tests: starts without the welcome screens
            androidIntentArguments: ['-a', 'android.intent.action.VIEW', '-d', 'about:blank', '--ez', 'performancetest', 'true'],
          }
        : { args: ['-headless'] }),
    };
    const { sessionId, capabilities } = await call(
      'POST',
      '/session',
      { capabilities: { alwaysMatch: { 'moz:firefoxOptions': options } } },
      startupTimeout,
    );
    const s = `/session/${sessionId}`;
    sessionRoute = s;
    console.log('Firefox', capabilities.browserVersion, capabilities.platformName);
    await call('POST', `${s}/timeouts`, { script: 25000, pageLoad: 30000 });
    const before = await call('GET', `${s}/window/handles`);
    await call(
      'POST',
      `${s}/moz/addon/install`,
      android ? { addon: fs.readFileSync(path.resolve(dist)).toString('base64'), temporary: true } : { path: path.resolve(dist), temporary: true },
      startupTimeout,
    );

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
      if (android && port) execFileSync('adb', ['reverse', `tcp:${port}`, `tcp:${port}`], { timeout: 15_000 });
    };
    const pageIn = (handle) => {
      const go = (work) => inTab(handle, work);
      return {
        handle,
        ev: async (js) => {
          const out = await go(() =>
            call('POST', `${s}/execute/async`, {
              script: `const done = arguments[arguments.length - 1]; (async () => (${js}))().then((v) => done({ v }), (e) => done({ e: String(e?.message ?? e) }))`,
              args: [],
            }),
          );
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
    const newTab = async (known) => {
      for (let i = 0; i < 60; i += 1) {
        const handle = (await call('GET', `${s}/window/handles`)).find((h) => !known.includes(h));
        if (handle) return pageIn(handle);
        await sleep(250);
      }
      throw new Error('OneBag did not open its page');
    };
    const findDashboard = async () => {
      const deadline = Date.now() + 25_000;
      let candidate = null;
      while (Date.now() < deadline) {
        const handles = await call('GET', `${s}/window/handles`);
        const added = handles.filter((h) => !before.includes(h));
        const ordered = [...added, ...handles.filter((h) => before.includes(h))];
        for (const handle of ordered) {
          if (added.includes(handle)) candidate = handle;
          const url = await inTab(handle, () => call('GET', `${s}/url`)).catch(() => '');
          if (typeof url === 'string' && url.includes('dashboard.html')) {
            return pageIn(handle);
          }
        }
        await sleep(300);
      }
      if (candidate) {
        const url = await inTab(candidate, () => call('GET', `${s}/url`)).catch(() => '(unknown)');
        throw new Error(`OneBag tab did not load dashboard.html (got ${url})`);
      }
      throw new Error('OneBag did not open its page');
    };
    const first = await findDashboard();
    // Wait until the dashboard tab exposes chrome.runtime (hydration can be slow on Android emulators)
    let runtimeReady = false;
    for (const deadline = Date.now() + 25_000; Date.now() < deadline; ) {
      if (await first.ev('Boolean(globalThis.chrome?.runtime?.id)').catch(() => false)) {
        runtimeReady = true;
        break;
      }
      await sleep(300);
    }
    if (!runtimeReady) throw new Error('OneBag dashboard.html did not expose chrome.runtime');

    const openExtension = async (file) => {
      const known = await call('GET', `${s}/window/handles`);
      await first.ev(`chrome.tabs.create({ url: chrome.runtime.getURL('${file}') }).then(() => true)`);
      const page = await newTab(known);
      await sleep(1500);
      return page;
    };
    if (agree) {
      // A real press: Firefox only asks its own question after one
      const agreeXpath = "//button[normalize-space()='Agree and start']";
      const deadline = Date.now() + 25_000;
      let id;
      while (Date.now() < deadline) {
        try {
          [id] = await inTab(first.handle, async () =>
            Object.values(await call('POST', `${s}/element`, { using: 'xpath', value: agreeXpath })),
          );
          if (id) break;
        } catch (err) {
          if (!/no such element/i.test(String(err?.message ?? err))) throw err;
        }
        await sleep(500);
      }
      if (!id) throw new Error('Timed out waiting for "Agree and start" button on dashboard.html');
      await inTab(first.handle, () => call('POST', `${s}/element/${id}/click`));
      await sleep(800);
    }
    return {
      open,
      openExtension,
      first,
      close: async () => {
        await call('DELETE', s, undefined, 15_000).catch(() => {});
        await shutdownDriver();
      },
    };
  } catch (err) {
    if (sessionRoute) await call('DELETE', sessionRoute, undefined, 10_000).catch(() => {});
    await shutdownDriver();
    throw err;
  }
}
