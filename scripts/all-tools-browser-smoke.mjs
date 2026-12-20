#!/usr/bin/env node
/**
 * Comprehensive headless-Chromium E2E smoke test for without.tools.
 *
 * Usage:
 *   node scripts/all-tools-browser-smoke.mjs
 *   node scripts/all-tools-browser-smoke.mjs --rasterize-og
 *   node scripts/all-tools-browser-smoke.mjs --interactive-only
 */
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const publicRoot = join(projectRoot, 'public')
const chromeBin = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const rasterizeOg = process.argv.includes('--rasterize-og')
const interactiveOnly = process.argv.includes('--interactive-only')

const tools = JSON.parse(await readFile(join(distRoot, 'tools.json'), 'utf8'))
const webTools = tools.filter((t) => !t.platforms || t.platforms.web !== false)

const coreRoutes = [
  '/',
  '/de/',
  '/pricing/',
  '/de/preise/',
  '/all-tools/',
  '/de/alle-tools/',
]

const toolRoutes = webTools.flatMap((t) => {
  const routes = []
  if (t.route?.en) routes.push(t.route.en)
  if (t.route?.de) routes.push(t.route.de)
  return routes
})

const allRoutes = [...new Set([...coreRoutes, ...toolRoutes])]

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'self'",
    )
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')

    if (url.pathname === '/__og/og.svg') {
      return send(res, 200, 'image/svg+xml;charset=utf-8', await readFile(join(publicRoot, 'og.svg')))
    }
    if (url.pathname === '/__og/og-en.svg') {
      return send(res, 200, 'image/svg+xml;charset=utf-8', await readFile(join(publicRoot, 'og-en.svg')))
    }
    if (url.pathname === '/__og/viral-compare-en.svg') {
      return send(res, 200, 'image/svg+xml;charset=utf-8', await readFile(join(publicRoot, 'viral-compare-en.svg')))
    }
    if (url.pathname === '/__og/viral-compare-de.svg') {
      return send(res, 200, 'image/svg+xml;charset=utf-8', await readFile(join(publicRoot, 'viral-compare-de.svg')))
    }
    if (url.pathname === '/__fixture.heic' && heicFixture) {
      return send(res, 200, 'image/heic', heicFixture.bytes)
    }

    const filePath = await resolveDistFile(url.pathname)
    if (!filePath) return send(res, 404, 'text/plain;charset=utf-8', 'not found')
    return send(res, 200, mimeType(filePath), await readFile(filePath))
  } catch (err) {
    return send(res, 500, 'text/plain;charset=utf-8', err instanceof Error ? err.stack || err.message : String(err))
  }
})

const profile = await mkdtemp(join(tmpdir(), 'without-all-tools-chrome-'))
const heicFixture = await createHeicFixture()
let child
let socket
let exitCode = 0

try {
  await new Promise((res, rej) => {
    server.once('error', rej)
    server.listen(0, '127.0.0.1', res)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind local preview server.')
  const origin = `http://127.0.0.1:${addr.port}`

  const browser = await launchChrome(chromeBin, profile)
  child = browser.child
  socket = browser.socket
  const { cdp, events } = browser

  await cdp('Runtime.enable')
  await cdp('Log.enable')
  await cdp('Network.enable')
  await cdp('Page.enable')

  if (rasterizeOg) {
    for (const [svgUrl, outFile, width, height] of [
      [`${origin}/__og/og.svg`, join(publicRoot, 'og.png'), 1568, 1003],
      [`${origin}/__og/og-en.svg`, join(publicRoot, 'og-en.png'), 1568, 1003],
      [`${origin}/__og/viral-compare-en.svg`, join(publicRoot, 'viral-compare-en.png'), 1600, 900],
      [`${origin}/__og/viral-compare-de.svg`, join(publicRoot, 'viral-compare-de.png'), 1600, 900],
    ]) {
      await cdp('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      })
      await navigateAndWait(cdp, svgUrl, 15_000)
      const shot = await cdp('Page.captureScreenshot', { format: 'png' })
      const buf = Buffer.from(shot.result.data, 'base64')
      await writeFile(outFile, buf)
      console.log(`Rasterized ${outFile} (${buf.length} bytes, ${width}x${height})`)
    }
    await cdp('Emulation.clearDeviceMetricsOverride')
  }

  const routeFailures = []
  let routesPassed = 0

  if (!interactiveOnly) {
    for (const route of allRoutes) {
      events.reset()
      const targetUrl = `${origin}${route}`
      try {
        await navigateAndWait(cdp, targetUrl, 15_000)
        await sleep(120)
        const routeErrors = collectPageErrors(events)
        if (routeErrors.length) {
          routeFailures.push({ route, errors: routeErrors })
          console.error(`FAIL [route] ${route}: ${routeErrors.join('; ')}`)
        } else {
          routesPassed++
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        routeFailures.push({ route, errors: [msg] })
        console.error(`FAIL [route] ${route}: ${msg}`)
      }
    }
    console.log(`\nRoute Sweep: ${routesPassed}/${allRoutes.length} routes passed, ${routeFailures.length} failed.`)
  }

  // Interactive E2E Suite
  const interactiveTests = [
    ['home:controls+drop', () => testHomeInteractive(cdp, origin)],
    ['home:packs+sponsors', () => testHomePacksAndSponsors(cdp, origin)],
    ['images:convert', () => testConvert(cdp, origin)],
    ...(heicFixture ? [['images:heic', () => testHeicConvert(cdp, origin)]] : []),
    ['images:exif', () => testExif(cdp, origin)],
    ['images:favicon', () => testFavicon(cdp, origin)],
    ['images:imageresize', () => testImageResize(cdp, origin)],
    ['images:wm', () => testWatermarkImage(cdp, origin)],
    ['pdf:pdfcompress', () => testPdfCompress(cdp, origin)],
    ['pdf:mdpdf', () => testMdPdf(cdp, origin)],
    ['pdf:invoice', () => testInvoice(cdp, origin)],
    ['pdf:cv', () => testCv(cdp, origin)],
    ['pdf:pdfwatermark', () => testPdfWatermark(cdp, origin)],
    ['files:zipfiles', () => testZipFiles(cdp, origin)],
    ['data:csv', () => testCsv(cdp, origin)],
    ['dev:jsonformat', () => testJsonFormat(cdp, origin)],
    ['dev:jwtbase64', () => testJwtBase64(cdp, origin)],
    ['dev:wordcount', () => testWordCount(cdp, origin)],
    ['dev:regextester', () => testRegexTester(cdp, origin)],
    ['dev:sqlformat', () => testSqlFormat(cdp, origin)],
    ['dev:yamljson', () => testYamlJson(cdp, origin)],
    ['dev:cronparse', () => testCronParse(cdp, origin)],
    ['dev:uuidgen', () => testUuidGen(cdp, origin)],
    ['dev:colorconvert', () => testColorConvert(cdp, origin)],
    ['media:audioprocess', () => testAudioProcess(cdp, origin)],
    ['ai:background', () => testBackgroundMount(cdp, origin)],
    ['ai:upscale', () => testUpscaleMount(cdp, origin)],
    ['ai:promptmask', () => testPromptMask(cdp, origin)],
    ['ai:llmpack', () => testLlmPack(cdp, origin)],
    ['dach:erechnung', () => testERechnung(cdp, origin)],
    ['dev:unicodestrip', () => testUnicodeStrip(cdp, origin)],
    ['images:shotframe', () => testShotFrame(cdp, origin)],
    ['tech:fingerprint', () => testFingerprint(cdp, origin)],
    ['tech:fileencrypt', () => testFileEncrypt(cdp, origin)],
    ['office:epcqr', () => testEpcQr(cdp, origin)],
    ['media:videoframe', () => testVideoFrame(cdp, origin)],
    ['viral:chatwrapped', () => testChatWrapped(cdp, origin)],
    ['viral:linkclean', () => testLinkClean(cdp, origin)],
    ['dev:envscan', () => testEnvScan(cdp, origin)],
    ['ai:localsummarize', () => testLocalSummarize(cdp, origin)],
    ['ai:aiwatermark', () => testAiWatermark(cdp, origin)],
  ]

  const interactiveFailures = []
  let interactivePassed = 0

  for (const [name, fn] of interactiveTests) {
    events.reset()
    try {
      const detail = await fn()
      const errs = collectPageErrors(events)
      if (errs.length) {
        throw new Error(errs.join('; '))
      }
      interactivePassed++
      console.log(`PASS [interactive] ${name}: ${detail}`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const diag = collectPageErrors(events)
      const rootText = await evalAsync(
        cdp,
        `(document.querySelector('#tool-root')?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 240)`,
      ).catch(() => '')
      const fullErr = [msg, ...(diag.length ? [`page: ${diag.join(' | ')}`] : []), ...(rootText ? [`root: ${rootText}`] : [])].join(' || ')
      interactiveFailures.push({ name, error: fullErr })
      console.error(`FAIL [interactive] ${name}: ${fullErr}`)
    }
  }

  console.log(`\nInteractive E2E: ${interactivePassed}/${interactiveTests.length} passed, ${interactiveFailures.length} failed.`)

  if (routeFailures.length > 0 || interactiveFailures.length > 0) {
    exitCode = 1
  }
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.close()
  if (child) {
    child.kill('SIGTERM')
    await waitForChildClose(child)
  }
  await new Promise((res) => server.close(res))
  await rm(profile, { recursive: true, force: true })
  if (heicFixture) await rm(heicFixture.dir, { recursive: true, force: true })
}
process.exit(exitCode)

function collectPageErrors(events) {
  const errs = []
  if (events.httpErrors.length) errs.push(`HTTP errors: ${JSON.stringify(events.httpErrors)}`)
  if (events.consoleErrors.length) errs.push(`console.error: ${events.consoleErrors.join(' | ')}`)
  if (events.runtimeExceptions.length) errs.push(`pageerror: ${events.runtimeExceptions.join(' | ')}`)
  if (events.cspViolations.length) errs.push(`CSP violations: ${events.cspViolations.join(' | ')}`)
  if (events.externalRequests.length) errs.push(`external requests: ${events.externalRequests.join(' | ')}`)
  return errs
}

async function evalAsync(cdp, expression) {
  const res = await cdp('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  })
  if (res?.result?.exceptionDetails) {
    const desc =
      res.result.exceptionDetails.exception?.description ||
      res.result.exceptionDetails.text ||
      'Runtime.evaluate exception'
    throw new Error(desc)
  }
  return res?.result?.result?.value
}

// Shared in-page helpers (function declaration so it is hoisted above top-level execution)
function getPageHelpers() {
  return `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(predicate, timeoutMs = 15000, label = 'condition') {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const val = await predicate();
      if (val) return val;
      await sleep(100);
    }
    throw new Error('Timed out waiting for ' + label);
  }
  async function makePngFile(name = 'sample.png', width = 64, height = 64) {
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#2563eb'; ctx.fillRect(0, 0, width / 2, height);
    ctx.fillStyle = '#16a34a'; ctx.fillRect(width / 2, 0, width / 2, height);
    const blob = await new Promise((res, rej) => c.toBlob((b) => b ? res(b) : rej(new Error('toBlob PNG failed')), 'image/png'));
    return new File([blob], name, { type: 'image/png' });
  }
  async function makeJpegFile(name = 'sample.jpg', width = 64, height = 64) {
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#dc2626'; ctx.fillRect(0, 0, width, height);
    const blob = await new Promise((res, rej) => c.toBlob((b) => b ? res(b) : rej(new Error('toBlob JPEG failed')), 'image/jpeg', 0.9));
    return new File([blob], name, { type: 'image/jpeg' });
  }
  function makeMinimalPdfFile(name = 'sample.pdf') {
    const body = [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >> endobj',
      '4 0 obj << /Length 44 >> stream',
      'BT /F1 12 Tf 20 100 Td (Hello WITHOUT) Tj ET',
      'endstream endobj',
      'xref',
      '0 5',
      '0000000000 65535 f ',
      '0000000009 00000 n ',
      '0000000058 00000 n ',
      '0000000115 00000 n ',
      '0000000198 00000 n ',
      'trailer << /Size 5 /Root 1 0 R >>',
      'startxref',
      '292',
      '%%EOF',
    ].join('\\n');
    return new File([new TextEncoder().encode(body)], name, { type: 'application/pdf' });
  }
  function makeWavFile(name = 'sample.wav', durationSec = 0.2, sampleRate = 8000) {
    const numSamples = Math.floor(durationSec * sampleRate);
    const buf = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);
    for (let i = 0; i < numSamples; i++) {
      const s = Math.sin(2 * Math.PI * 440 * (i / sampleRate));
      view.setInt16(44 + i * 2, Math.round(s * 16000), true);
    }
    return new File([buf], name, { type: 'audio/wav' });
  }
  function attachFileToInput(input, file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function clickPrimaryAction(selector) {
    const btn = selector
      ? document.querySelector(selector)
      : document.querySelector('#tool-root button.btn:not(.ghost):not([disabled]), main button.btn:not(.ghost):not([disabled]), main button[type="submit"]:not([disabled])');
    if (btn && !btn.disabled) btn.click();
    return Boolean(btn);
  }
  async function waitForBlobDownload(timeoutMs = 15000, selector = '#tool-root a[download][href^="blob:"], a[download][href^="blob:"]') {
    const link = await waitFor(
      () => document.querySelector(selector),
      timeoutMs,
      'blob download link'
    );
    return { download: link.getAttribute('download') || '', href: link.href };
  }
`
}

async function testHomeInteractive(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const themeBtn = document.querySelector('[data-theme-toggle], button[aria-label*="theme" i], button[aria-label*="dark" i]');
      let darkToggled = false;
      if (themeBtn) {
        const before = document.documentElement.dataset.theme || document.documentElement.className;
        themeBtn.click();
        const after = document.documentElement.dataset.theme || document.documentElement.className;
        darkToggled = before !== after;
      }
      const hasLangSwitch = Boolean(document.querySelector('header a[href="/de/"], header a[href^="/de"]'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
      await sleep(150);
      const dialog = document.querySelector('dialog[open], [role="dialog"]');
      const cmdKOpened = Boolean(dialog) || document.activeElement?.id === 'tool-search';
      if (dialog && typeof dialog.close === 'function') dialog.close();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      // Network Proof dialog (#header-zero-proof -> .proof-dialog)
      let proofDialogOpened = false;
      let proofZeroExternal = false;
      const proofBtn = document.querySelector('#header-zero-proof');
      if (proofBtn) {
        proofBtn.click();
        await sleep(150);
        const proofDialog = document.querySelector('dialog.proof-dialog[open], .proof-dialog[open], dialog.proof-dialog');
        proofDialogOpened = Boolean(proofDialog);
        if (proofDialog) {
          proofZeroExternal = (proofDialog.textContent || '').includes('0');
          if (typeof proofDialog.close === 'function') proofDialog.close();
        }
      }

      // Drop Anything: inject synthetic PNG into home file input
      const input = document.querySelector('main input[type="file"], input[type="file"]');
      let suggestionHref = '';
      if (input) {
        const png = await makePngFile('drop-test.png', 32, 32);
        attachFileToInput(input, png);
        const link = await waitFor(() => document.querySelector('a[href*="/en/"]'), 5000, 'drop suggestion link').catch(() => null);
        if (link) {
          suggestionHref = link.getAttribute('href') || '';
          link.click();
        }
      }
      return { darkToggled, hasLangSwitch, cmdKOpened, proofDialogOpened, proofZeroExternal, suggestionHref };
    })()`,
  )
  if (!res.hasLangSwitch) throw new Error(`Missing EN/DE switch: ${JSON.stringify(res)}`)
  if (!res.cmdKOpened) throw new Error(`Cmd+K dialog did not open: ${JSON.stringify(res)}`)
  if (!res.proofDialogOpened) throw new Error(`Network proof dialog did not open: ${JSON.stringify(res)}`)
  return JSON.stringify(res)
}

async function testHomePacksAndSponsors(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/?pack=students`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const activePill = document.querySelector('.pack-pill.is-active');
      const activePackId = activePill?.getAttribute('data-pack-id') || '';
      const banner = document.querySelector('#pack-banner');
      const bannerVisible = Boolean(banner && !banner.hidden && (banner.textContent || '').includes('Students'));
      const sponsorSlots = Array.from(document.querySelectorAll('[data-sponsor-slot]')).map((el) => el.getAttribute('data-sponsor-slot'));
      const hasFoundingSponsor = sponsorSlots.includes('founding-sponsor-1') && sponsorSlots.includes('founding-sponsor-2');
      const has99Price = (document.querySelector('.sponsor-rail')?.textContent || '').includes('€99/mo');
      const shieldVisible = Boolean(document.querySelector('.shield-stats-card'));
      return { activePackId, bannerVisible, sponsorCount: sponsorSlots.length, hasFoundingSponsor, has99Price, shieldVisible };
    })()`,
  )
  if (res.activePackId !== 'students') throw new Error(`Expected students pack active: ${JSON.stringify(res)}`)
  if (!res.bannerVisible) throw new Error(`Expected Students .pack-banner visible: ${JSON.stringify(res)}`)
  if (!res.hasFoundingSponsor || !res.has99Price) throw new Error(`Expected Founding Sponsor €99/mo slots on Home: ${JSON.stringify(res)}`)
  if (!res.shieldVisible) throw new Error(`Expected Local Privacy Shield card on Home: ${JSON.stringify(res)}`)
  return JSON.stringify(res)
}

async function testConvert(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/heic-to-jpg/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#conv-file, input[type="file"]'), 5000, 'convert file input');
      const formatSel = document.querySelector('#conv-format');
      if (formatSel) { formatSel.value = 'webp'; formatSel.dispatchEvent(new Event('change', { bubbles: true })); }
      attachFileToInput(input, await makePngFile('test.png', 32, 32));
      await waitFor(() => { const b = document.querySelector('#conv-go'); return b && !b.disabled; }, 5000, 'conv-go enabled');
      clickPrimaryAction('#conv-go');
      const webpOut = await waitForBlobDownload(15000);
      const chainBar = await waitFor(() => document.querySelector('.tool-chain-bar'), 5000, 'tool-chain-bar').catch(() => null);
      return { webpName: webpOut.download, hasToolChainBar: Boolean(chainBar) };
    })()`,
  )
  if (!res.webpName) throw new Error(`Convert produced empty filename: ${JSON.stringify(res)}`)
  if (!res.hasToolChainBar) throw new Error(`Tool chain bar did not appear after convert: ${JSON.stringify(res)}`)
  return `${res.webpName} (chain-bar=ok)`
}

async function testExif(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/remove-exif/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#exif-file, input[type="file"]'), 5000, 'exif file input');
      attachFileToInput(input, await makeJpegFile('photo.jpg', 32, 32));
      await waitFor(() => { const b = document.querySelector('#exif-go'); return b && !b.disabled; }, 5000, 'exif-go enabled');
      clickPrimaryAction('#exif-go');
      return await waitForBlobDownload(15000);
    })()`,
  )
  if (!res.download) throw new Error(`EXIF produced empty filename: ${JSON.stringify(res)}`)
  return res.download
}

async function testFavicon(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/favicon-generator/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#favicon-file, input[type="file"]'), 5000, 'favicon file input');
      attachFileToInput(input, await makePngFile('logo.png', 64, 64));
      await waitFor(() => { const b = document.querySelector('#favicon-go'); return b && !b.disabled; }, 5000, 'favicon-go enabled');
      clickPrimaryAction('#favicon-go');
      return await waitForBlobDownload(15000);
    })()`,
  )
  if (!res.download) throw new Error(`Favicon produced empty filename: ${JSON.stringify(res)}`)
  return res.download
}

async function testImageResize(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/resize-image-dimensions/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#imageresize-file, input[type="file"]'), 5000, 'imageresize file input');
      attachFileToInput(input, await makePngFile('resize.png', 64, 64));
      await waitFor(() => {
        const b = document.querySelector('#imageresize-go');
        return b && !b.disabled && !b.closest('[hidden]');
      }, 8000, 'imageresize-go ready');
      const w = document.querySelector('#imageresize-width');
      if (w) { w.value = '32'; w.dispatchEvent(new Event('input', { bubbles: true })); }
      clickPrimaryAction('#imageresize-go');
      return await waitForBlobDownload(15000);
    })()`,
  )
  if (!res.download) throw new Error(`ImageResize produced empty filename: ${JSON.stringify(res)}`)
  return res.download
}

async function testHeicConvert(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/heic-to-jpg/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#conv-file, input[type="file"]'), 5000, 'heic file input');
      const formatSel = document.querySelector('#conv-format');
      if (formatSel) { formatSel.value = 'jpg'; formatSel.dispatchEvent(new Event('change', { bubbles: true })); }
      const resp = await fetch('/__fixture.heic');
      if (!resp.ok) throw new Error('HEIC fixture fetch failed');
      const blob = await resp.blob();
      attachFileToInput(input, new File([blob], 'photo.heic', { type: 'image/heic' }));
      await waitFor(() => { const b = document.querySelector('#conv-go'); return b && !b.disabled; }, 5000, 'conv-go enabled for HEIC');
      clickPrimaryAction('#conv-go');
      return await waitForBlobDownload(25000);
    })()`,
  )
  if (!res.download.toLowerCase().endsWith('.jpg')) throw new Error(`HEIC convert did not return JPG: ${JSON.stringify(res)}`)
  return res.download
}

async function testWatermarkImage(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/watermark-image/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#wm-file'), 5000, 'wm-file input');
      attachFileToInput(input, await makePngFile('wm.png', 64, 64));
      await waitFor(() => { const b = document.querySelector('#wm-go'); return b && !b.disabled; }, 5000, 'wm-go enabled');
      clickPrimaryAction('#wm-go');
      return await waitForBlobDownload(15000);
    })()`,
  )
  if (!res.download) throw new Error(`Watermark image produced empty filename: ${JSON.stringify(res)}`)
  return res.download
}

async function testCv(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/create-resume/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      await waitFor(() => document.querySelector('#cv-create'), 5000, 'cv-create button');
      for (const el of document.querySelectorAll('#cv-form input[required], #cv-form textarea[required]')) {
        if (!el.value) {
          el.value = el.type === 'email' ? 'ada@example.com' : 'Ada Lovelace';
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      clickPrimaryAction('#cv-create');
      return await waitForBlobDownload(15000);
    })()`,
  )
  if (!res.download.toLowerCase().endsWith('.pdf')) throw new Error(`CV builder did not return PDF: ${JSON.stringify(res)}`)
  return res.download
}

async function testPdfWatermark(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/watermark-pdf/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#pdfwatermark-file'), 5000, 'pdfwatermark-file input');
      attachFileToInput(input, makeMinimalPdfFile('wm.pdf'));
      await waitFor(() => { const b = document.querySelector('#pdfwatermark-go'); return b && !b.disabled; }, 5000, 'pdfwatermark-go enabled');
      clickPrimaryAction('#pdfwatermark-go');
      return await waitForBlobDownload(15000);
    })()`,
  )
  if (!res.download.toLowerCase().endsWith('.pdf')) throw new Error(`PDF watermark did not return PDF: ${JSON.stringify(res)}`)
  return res.download
}

async function testZipFiles(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/create-extract-zip/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#zipfiles-input'), 5000, 'zipfiles-input');
      attachFileToInput(input, new File(['hello without'], 'hello.txt', { type: 'text/plain' }));
      await waitFor(() => { const b = document.querySelector('#zipfiles-go'); return b && !b.disabled; }, 5000, 'zipfiles-go enabled');
      clickPrimaryAction('#zipfiles-go');
      return await waitForBlobDownload(15000);
    })()`,
  )
  if (!res.download.toLowerCase().endsWith('.zip')) throw new Error(`zipfiles did not return ZIP: ${JSON.stringify(res)}`)
  return res.download
}

async function testPdfCompress(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/compress-pdf/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#compress-file, input[type="file"]'), 5000, 'pdfcompress file input');
      const modeSel = document.querySelector('#compress-mode');
      if (modeSel) {
        const structOpt = [...modeSel.options].find((o) => /structure|lossless/i.test(o.value));
        if (structOpt) { modeSel.value = structOpt.value; modeSel.dispatchEvent(new Event('change', { bubbles: true })); }
      }
      attachFileToInput(input, makeMinimalPdfFile('doc.pdf'));
      await waitFor(() => { const b = document.querySelector('#compress-go'); return b && !b.disabled; }, 5000, 'compress-go enabled');
      clickPrimaryAction('#compress-go');
      return await waitForBlobDownload(20000);
    })()`,
  )
  if (!res.download.toLowerCase().endsWith('.pdf')) throw new Error(`pdfcompress did not return a PDF: ${JSON.stringify(res)}`)
  return res.download
}

async function testMdPdf(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/markdown-to-pdf/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const captured = [];
      const origCreate = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (obj) => {
        if (obj instanceof Blob) captured.push({ type: obj.type, size: obj.size });
        return origCreate(obj);
      };
      const ta = await waitFor(() => document.querySelector('#tool-root textarea'), 5000, 'mdpdf textarea');
      ta.value = '# Report\\n\\n| Col A | Col B |\\n| --- | --- |\\n| 1 | 2 |\\n';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      clickPrimaryAction('#mdpdf-pdf');
      const pdfBlob = await waitFor(() => captured.find((b) => b.type === 'application/pdf' && b.size > 100), 15000, 'mdpdf PDF blob');
      URL.createObjectURL = origCreate;
      return pdfBlob;
    })()`,
  )
  return `document.pdf (${res.size} B)`
}

async function testInvoice(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/invoice-generator/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      await waitFor(() => document.querySelector('#invoice-create'), 5000, 'invoice-create button');
      const fill = (sel, val) => {
        const el = document.querySelector(sel);
        if (el) { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }
      };
      fill('#invoice-sender', 'Without Studio\\nMusterstr. 1\\n10115 Berlin');
      fill('#invoice-recipient', 'Client GmbH\\nBeispielweg 2\\n80331 Munich');
      fill('#invoice-number', 'INV-2026-001');
      fill('[data-line-description]', 'Consulting');
      fill('[data-line-price]', '120.00');
      clickPrimaryAction('#invoice-create');
      return await waitForBlobDownload(15000);
    })()`,
  )
  if (!res.download.toLowerCase().endsWith('.pdf')) throw new Error(`invoice did not return a PDF: ${JSON.stringify(res)}`)
  return res.download
}

async function testCsv(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/csv-analysis/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#csv-file, input[type="file"]'), 5000, 'csv file input');
      const csvFile = new File(['name,score\\nAlice,95\\nBob,88\\n'], 'scores.csv', { type: 'text/csv' });
      attachFileToInput(input, csvFile);
      await waitFor(() => { const b = document.querySelector('#csv-start'); return b && !b.disabled; }, 5000, 'csv-start enabled');
      clickPrimaryAction('#csv-start');
      await waitFor(() => (document.querySelector('#tool-root')?.textContent || '').includes('Alice'), 10000, 'CSV parsed output');
      return { ok: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testJsonFormat(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/json-formatter/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const ta = await waitFor(() => document.querySelector('#jsonformat-input, #tool-root textarea'), 5000, 'jsonformat textarea');
      ta.value = '{"b":1,"a":2}';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      clickPrimaryAction('#jsonformat-go');
      await waitFor(() => {
        const out = document.querySelector('#jsonformat-output');
        return (out?.value || out?.textContent || '').includes('"a"');
      }, 5000, 'formatted JSON');
      return { ok: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testJwtBase64(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/jwt-base64-decoder/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const ta = await waitFor(() => document.querySelector('#jwt-input, #tool-root textarea'), 5000, 'jwtbase64 textarea');
      ta.value = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IldpdGhvdXQifQ.signature';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => {
        const text = (document.querySelector('#jwt-payload')?.textContent || '') + (document.querySelector('#jwt-header')?.textContent || '') + (document.querySelector('#tool-root')?.textContent || '');
        return text.includes('Without') || text.includes('HS256');
      }, 5000, 'decoded JWT payload');
      return { ok: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testWordCount(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/word-counter/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const ta = await waitFor(() => document.querySelector('main textarea'), 5000, 'wordcount textarea');
      ta.value = 'Hello world from without tools';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => (document.querySelector('main')?.textContent || '').includes('5'), 5000, 'word count 5');
      return { ok: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testRegexTester(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/regex-tester/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('main input[type="text"]'), 5000, 'regex pattern input');
      const ta = await waitFor(() => document.querySelector('main textarea'), 5000, 'regex test textarea');
      input.value = '\\\\d+';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      ta.value = 'abc 123 def 456';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => (document.querySelector('main')?.textContent || '').includes('123'), 5000, 'regex match 123');
      return { ok: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testSqlFormat(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/sql-formatter/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const ta = await waitFor(() => document.querySelector('#sqlformat-input, #tool-root textarea'), 5000, 'sqlformat textarea');
      ta.value = 'select id, name from users where active = 1 order by id desc';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      clickPrimaryAction('#sqlformat-go');
      await waitFor(() => {
        const out = document.querySelector('#sqlformat-output');
        return (out?.value || out?.textContent || '').includes('SELECT');
      }, 5000, 'formatted SQL');
      return { ok: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testYamlJson(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/yaml-json-toml/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const ta = await waitFor(() => document.querySelector('#yamljson-input, #tool-root textarea'), 5000, 'yamljson textarea');
      ta.value = 'name: without\\nlocal: true\\n';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      clickPrimaryAction('#yamljson-go');
      await waitFor(() => {
        const out = document.querySelector('#yamljson-output');
        return (out?.value || out?.textContent || '').includes('without');
      }, 5000, 'converted YAML/JSON');
      return { ok: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testCronParse(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/cron-explainer/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#tool-root input[type="text"]'), 5000, 'cron input');
      input.value = '*/15 * * * *';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => (document.querySelector('#tool-root')?.textContent || '').includes('15'), 5000, 'cron explanation');
      return { ok: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testUuidGen(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/uuid-ulid-generator/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      await waitFor(() => document.querySelector('#uuid-go'), 5000, 'uuid-go button');
      clickPrimaryAction('#uuid-go');
      await waitFor(() => {
        const out = document.querySelector('#uuid-output');
        return /[0-9a-f]{8}-[0-9a-f]{4}-/i.test(out?.value || out?.textContent || '');
      }, 5000, 'generated UUID');
      return { ok: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testColorConvert(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/color-converter-contrast/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#tool-root input[type="text"]'), 5000, 'color input');
      input.value = '#2563eb';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => (document.querySelector('#tool-root')?.textContent || '').toLowerCase().includes('oklch'), 5000, 'converted OKLCH color');
      return { ok: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testAudioProcess(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/convert-trim-audio/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#tool-root input[type="file"], input[type="file"]'), 5000, 'audioprocess file input');
      attachFileToInput(input, makeWavFile('tone.wav', 0.2, 8000));
      await sleep(300);
      clickPrimaryAction();
      return await waitForBlobDownload(15000);
    })()`,
  )
  if (!res.download) throw new Error(`audioprocess produced empty filename: ${JSON.stringify(res)}`)
  return res.download
}

async function testBackgroundMount(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/remove-background/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('input[type="file"]'), 5000, 'background file input');
      attachFileToInput(input, await makePngFile('person.png', 32, 32));
      await sleep(300);
      return { mounted: true };
    })()`,
  )
  return JSON.stringify(res)
}

async function testUpscaleMount(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/upscale-image/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('input[type="file"]'), 5000, 'upscale file input');
      attachFileToInput(input, await makePngFile('tiny.png', 16, 16));
      await sleep(300);
      return { mounted: true, hasFormat: Boolean(document.querySelector('#upscale-format')) };
    })()`,
  )
  return JSON.stringify(res)
}

async function testPromptMask(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/ai-prompt-anonymizer/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#promptmask-input'), 5000, 'promptmask input');
      input.value = 'Please wire to alice@example.com with IBAN DE89370400440532013000.';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const masked = await waitFor(() => {
        const out = document.querySelector('#promptmask-output');
        const val = out?.value || '';
        return val.includes('[EMAIL_1]') && val.includes('[IBAN_1]') ? val : null;
      }, 5000, 'masked prompt output');
      const reply = document.querySelector('#promptmask-reply');
      reply.value = 'Confirmed for [EMAIL_1] on account [IBAN_1].';
      reply.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#promptmask-restore')?.click();
      const restored = await waitFor(() => {
        const out = document.querySelector('#promptmask-restored');
        const val = out?.value || '';
        return val.includes('alice@example.com') && val.includes('DE89370400440532013000') ? val : null;
      }, 5000, 'restored prompt output');
      return { maskedLen: masked.length, restoredOk: Boolean(restored) };
    })()`,
  )
  return JSON.stringify(res)
}

async function testLlmPack(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/llm-context-packager/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const input = await waitFor(() => document.querySelector('#llmpack-files'), 5000, 'llmpack file input');
      const mdFile = new File(['# Architecture\\n\\nZero-upload local browser tools.\\n'], 'README.md', { type: 'text/markdown' });
      attachFileToInput(input, mdFile);
      const preview = await waitFor(() => {
        const out = document.querySelector('#llmpack-preview');
        const tokens = Number((document.querySelector('#llmpack-tokens')?.textContent || '0').replace(/[^0-9]/g, ''));
        return (out?.value || '').includes('README.md') && tokens > 0 ? { tokens, len: out.value.length } : null;
      }, 5000, 'llmpack bundle preview');
      return preview;
    })()`,
  )
  return JSON.stringify(res)
}

async function testERechnung(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/e-invoice-viewer/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const demoBtn = await waitFor(() => document.querySelector('#er-demo'), 5000, 'erechnung demo button');
      demoBtn.click();
      await waitFor(() => {
        const preview = document.querySelector('#er-preview');
        return preview && !preview.hidden && (preview.textContent || '').trim().length > 40;
      }, 10000, 'erechnung preview');
      const dl = await waitForBlobDownload(15000);
      return { download: dl.download };
    })()`,
  )
  if (!res.download || !res.download.toLowerCase().endsWith('.pdf')) {
    throw new Error(`erechnung did not produce PDF download: ${JSON.stringify(res)}`)
  }
  return res.download
}

async function testUnicodeStrip(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/hidden-unicode-cleaner/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const sampleBtn = await waitFor(() => document.querySelector('#uc-sample'), 5000, 'unicodestrip sample button');
      sampleBtn.click();
      const result = await waitFor(() => {
        const marks = document.querySelectorAll('#uc-inspector mark.uc-mark').length;
        const cleaned = document.querySelector('#uc-output')?.value || '';
        return marks > 0 && cleaned.length > 0 ? { marks, cleanedLen: cleaned.length } : null;
      }, 5000, 'unicodestrip highlights and cleaned text');
      return result;
    })()`,
  )
  return JSON.stringify(res)
}

async function testShotFrame(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/screenshot-beautifier/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const demoBtn = await waitFor(() => document.querySelector('#shotframe-demo'), 5000, 'shotframe demo button');
      demoBtn.click();
      const result = await waitFor(() => {
        const canvas = document.querySelector('#shotframe-canvas');
        const dl = document.querySelector('#shotframe-actions a[download][href^="blob:"]');
        return canvas && canvas.width > 0 && canvas.height > 0 && dl
          ? { width: canvas.width, height: canvas.height, download: dl.getAttribute('download') }
          : null;
      }, 10000, 'shotframe canvas and PNG download');
      return result;
    })()`,
  )
  return JSON.stringify(res)
}

async function testFingerprint(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/browser-privacy-check/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const result = await waitFor(() => {
        const scoreTitle = document.querySelector('#fp-score-title')?.textContent?.trim() || '';
        const text = document.querySelector('#fp-groups')?.textContent || '';
        const hashMatch = text.match(/[0-9a-f]{64}/i);
        const dl = document.querySelector('#fp-actions a[download][href^="blob:"]');
        return scoreTitle && hashMatch && dl
          ? { scoreTitle, hashPrefix: hashMatch[0].slice(0, 12), download: dl.getAttribute('download') }
          : null;
      }, 10000, 'fingerprint scan, Canvas SHA-256 hash, and JSON download');
      return result;
    })()`,
  )
  return JSON.stringify(res)
}

async function testFileEncrypt(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/encrypt-file/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const mode = await waitFor(() => document.querySelector('#fe-mode'), 5000, 'fileencrypt mode select');
      mode.value = 'text';
      mode.dispatchEvent(new Event('change', { bubbles: true }));
      const textInput = document.querySelector('#fe-text');
      const pwInput = document.querySelector('#fe-password');
      textInput.value = 'TopSecretMessage-2026!';
      pwInput.value = 'SmokeTestPass!2026';
      pwInput.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#fe-encrypt-text').click();
      const encrypted = await waitFor(() => {
        const area = document.querySelector('#fe-text-result');
        return area && area.value.startsWith('WITHOUT-ENC-V1:') ? area.value : null;
      }, 10000, 'encrypted WITHOUT-ENC-V1 armored text');
      textInput.value = encrypted;
      document.querySelector('#fe-decrypt-text').click();
      const decrypted = await waitFor(() => {
        const area = document.querySelector('#fe-text-result');
        return area && area.value === 'TopSecretMessage-2026!' ? area.value : null;
      }, 10000, 'decrypted plaintext round-trip');
      return { armoredPrefix: encrypted.slice(0, 15), decrypted };
    })()`,
  )
  return JSON.stringify(res)
}

async function testEpcQr(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/sepa-girocode-qr/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const demoBtn = await waitFor(() => document.querySelector('#epc-demo'), 5000, 'epcqr demo button');
      demoBtn.click();
      const result = await waitFor(() => {
        const badge = document.querySelector('#epc-iban-badge')?.textContent || '';
        const links = Array.from(document.querySelectorAll('#epc-output a[download][href^="blob:"]'));
        const names = links.map((a) => a.getAttribute('download'));
        return badge.includes('✓') && names.includes('girocode.png') && names.includes('girocode.svg')
          ? { badge: badge.slice(0, 32), downloads: names }
          : null;
      }, 10000, 'valid IBAN badge and PNG/SVG downloads');
      return result;
    })()`,
  )
  return JSON.stringify(res)
}

async function testChatWrapped(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/whatsapp-chat-wrapped/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const demoBtn = await waitFor(() => document.querySelector('#cw-demo'), 5000, 'chatwrapped demo button');
      demoBtn.click();
      const result = await waitFor(() => {
        const resultEl = document.querySelector('#cw-result');
        const ready = resultEl?.dataset?.resultReady === 'true';
        const visible = resultEl && getComputedStyle(resultEl).display !== 'none';
        const msgs = document.querySelector('#cw-stat-msgs')?.textContent?.trim() || '';
        const dl = document.querySelector('#cw-download-slot a[download][href^="blob:"]');
        return ready && visible && Number.parseInt(msgs, 10) >= 20 && dl
          ? { msgs, download: dl.getAttribute('download') }
          : null;
      }, 10000, 'chatwrapped stats, visible result card, and Story PNG download');
      return result;
    })()`,
  )
  return JSON.stringify(res)
}

async function testLinkClean(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/clean-share-link/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const demoBtn = await waitFor(() => document.querySelector('#lc-demo'), 5000, 'linkclean demo button');
      demoBtn.click();
      const result = await waitFor(() => {
        const resultEl = document.querySelector('#lc-result');
        const ready = resultEl?.dataset?.resultReady === 'true';
        const visible = resultEl && getComputedStyle(resultEl).display !== 'none';
        const alertEl = document.querySelector('#lc-doxx-alert');
        const out = document.querySelector('#lc-output')?.value || '';
        return ready && visible && alertEl && !alertEl.hidden && out.includes('/dp/B0935DN1BN') && !out.includes('igsh=')
          ? { doxxCount: document.querySelector('#lc-stat-doxx')?.textContent, cleanSample: out.slice(0, 60) }
          : null;
      }, 10000, 'linkclean visible result card, doxx alert, and clean URL');
      return result;
    })()`,
  )
  return JSON.stringify(res)
}

async function testEnvScan(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/env-secret-scanner/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const sampleBtn = await waitFor(() => document.querySelector('#envscan-sample'), 5000, 'envscan sample button');
      sampleBtn.click();
      const result = await waitFor(() => {
        const resultEl = document.querySelector('#envscan-result');
        const ready = resultEl?.dataset?.resultReady === 'true';
        const visible = resultEl && getComputedStyle(resultEl).display !== 'none';
        const rows = document.querySelectorAll('#envscan-tbody tr').length;
        const example = document.querySelector('#envscan-example')?.value || '';
        return ready && visible && rows >= 3 && example.length > 20
          ? { findings: rows, exampleChars: example.length }
          : null;
      }, 10000, 'envscan visible result card, leak findings, and .env.example');
      return result;
    })()`,
  )
  return JSON.stringify(res)
}

async function testLocalSummarize(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/local-ai-summarizer/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const sampleBtn = await waitFor(() => document.querySelector('#lsum-sample'), 5000, 'localsummarize sample button');
      sampleBtn.click();
      const result = await waitFor(() => {
        const resultEl = document.querySelector('#lsum-result');
        const ready = resultEl?.dataset?.resultReady === 'true';
        const visible = resultEl && getComputedStyle(resultEl).display !== 'none';
        const out = document.querySelector('#lsum-output')?.value || '';
        const reduction = document.querySelector('#lsum-reduction')?.textContent?.trim() || '';
        return ready && visible && out.length > 40 && reduction.length > 0
          ? { reduction, summaryChars: out.length }
          : null;
      }, 10000, 'localsummarize visible result card, summary, and reduction stats');
      return result;
    })()`,
  )
  return JSON.stringify(res)
}

async function testAiWatermark(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/ai-watermark-c2pa-lab/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const sampleTextBtn = await waitFor(() => document.querySelector('#awm-sample-text'), 5000, 'awm-sample-text button');
      sampleTextBtn.click();
      const textStats = await waitFor(() => {
        const resultEl = document.querySelector('#awm-text-result');
        const ready = resultEl?.dataset?.resultReady === 'true';
        const visible = resultEl && getComputedStyle(resultEl).display !== 'none';
        const out = document.querySelector('#awm-text-output')?.value || '';
        const pct = Number(document.querySelector('#awm-disrupt-bar')?.value || 0);
        const islands = document.querySelector('#awm-islands')?.textContent?.trim() || '';
        return ready && visible && out.length > 50 && pct >= 60 && islands.length > 0
          ? { pct, outChars: out.length }
          : null;
      }, 10000, 'aiwatermark visible text result + disruption >= 60% + islands inspector');

      const modeFileBtn = await waitFor(() => document.querySelector('#awm-mode-file'), 5000, 'awm-mode-file button');
      modeFileBtn.click();
      const sampleFileBtn = await waitFor(() => document.querySelector('#awm-sample-file'), 5000, 'awm-sample-file button');
      sampleFileBtn.click();
      const fileStats = await waitFor(() => {
        const resultEl = document.querySelector('#awm-file-result');
        const ready = resultEl?.dataset?.resultReady === 'true';
        const visible = resultEl && getComputedStyle(resultEl).display !== 'none';
        const verdict = document.querySelector('#awm-file-verdict')?.textContent || '';
        const canvas = document.querySelector('#awm-xray-canvas');
        const verify = document.querySelector('#awm-verify-badge')?.textContent || '';
        const link = document.querySelector('#awm-clean-download-slot a[download][href^="blob:"]');
        return ready && visible && /C2PA/i.test(verdict) && canvas && canvas.width > 0 && /PSNR/i.test(verify) && link
          ? { verdict: verdict.trim(), verify: verify.trim(), download: link.getAttribute('download') }
          : null;
      }, 10000, 'aiwatermark visible file result + C2PA + LSB X-Ray + Deep Clean PSNR + blob');

      return { textStats, fileStats };
    })()`,
  )
  return JSON.stringify(res)
}

async function testVideoFrame(cdp, origin) {
  await navigateAndWait(cdp, `${origin}/en/video-frame-extractor/`, 15_000)
  const res = await evalAsync(
    cdp,
    `(async () => {
      ${getPageHelpers()}
      const mounted = await waitFor(() => {
        const fileInput = document.querySelector('input[type="file"]');
        const selects = document.querySelectorAll('select');
        return fileInput && selects.length >= 1 ? { hasFileInput: true, selectCount: selects.length } : null;
      }, 5000, 'videoframe mount and format controls');
      return mounted;
    })()`,
  )
  return JSON.stringify(res)
}

async function resolveDistFile(pathname) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  const normalized = decoded.replace(/^\/+/, '')
  const candidate = resolve(distRoot, normalized)
  if (!candidate.startsWith(distRoot + sep) && candidate !== distRoot) return null
  if (await isFile(candidate)) return candidate
  const indexCandidate = join(candidate, 'index.html')
  if (await isFile(indexCandidate)) return indexCandidate
  return null
}

function send(res, status, contentType, body) {
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store' })
  res.end(body)
}

function mimeType(path) {
  const ext = extname(path).toLowerCase()
  if (ext === '.html') return 'text/html;charset=utf-8'
  if (ext === '.js' || ext === '.mjs') return 'text/javascript;charset=utf-8'
  if (ext === '.css') return 'text/css;charset=utf-8'
  if (ext === '.svg') return 'image/svg+xml;charset=utf-8'
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.wasm') return 'application/wasm'
  if (ext === '.json' || ext === '.webmanifest') return 'application/json;charset=utf-8'
  return 'application/octet-stream'
}

async function isFile(path) {
  try {
    return (await stat(path)).isFile()
  } catch (err) {
    if (err?.code === 'ENOENT') return false
    throw err
  }
}

async function launchChrome(command, userDataDir) {
  const args = [
    '--headless=new',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-sync',
    '--no-first-run',
    `--user-data-dir=${userDataDir}`,
    '--remote-debugging-port=0',
    'about:blank',
  ]
  const proc = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  proc.stdout.setEncoding('utf8')
  proc.stderr.setEncoding('utf8')
  let diagnostics = ''
  let resolveUrl
  let rejectUrl
  const debuggerUrlPromise = new Promise((res, rej) => {
    resolveUrl = res
    rejectUrl = rej
  })
  const record = (chunk) => {
    diagnostics = `${diagnostics}${chunk}`.slice(-8_000)
    const match = diagnostics.match(/DevTools listening on (ws:\/\/[^\s]+)/)
    if (match) resolveUrl(match[1])
  }
  proc.stdout.on('data', record)
  proc.stderr.on('data', record)
  proc.once('error', rejectUrl)
  proc.once('close', (code) => rejectUrl(new Error(`Chrome exited early (${code}).\n${diagnostics}`)))

  const browserUrl = await withTimeout(debuggerUrlPromise, 10_000, 'Chrome did not expose DevTools.')
  const target = await waitForTarget(new URL(browserUrl).port, 10_000)
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await withTimeout(
    new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true })
      ws.addEventListener('error', () => rej(new Error('Could not connect to Chrome CDP.')), { once: true })
    }),
    10_000,
    'Could not connect to Chrome CDP.',
  )

  const events = {
    consoleErrors: [],
    runtimeExceptions: [],
    cspViolations: [],
    externalRequests: [],
    httpErrors: [],
    reset() {
      this.consoleErrors = []
      this.runtimeExceptions = []
      this.cspViolations = []
      this.externalRequests = []
      this.httpErrors = []
    },
  }

  let currentOrigin = ''
  const cdp = createCdpClient(ws, (event) => {
    if (event.method === 'Runtime.exceptionThrown') {
      const msg = event.params?.exceptionDetails?.exception?.description || event.params?.exceptionDetails?.text || 'pageerror'
      events.runtimeExceptions.push(msg)
    }
    if (event.method === 'Runtime.consoleAPICalled' && event.params?.type === 'error') {
      const msg = event.params?.args?.map((a) => a.value ?? a.description ?? '').join(' ') || 'console.error'
      events.consoleErrors.push(msg)
    }
    if (event.method === 'Log.entryAdded' && event.params?.entry?.source === 'security') {
      events.cspViolations.push(event.params.entry.text)
    }
    if (event.method === 'Network.requestWillBeSent') {
      const reqUrl = event.params?.request?.url
      if (typeof reqUrl === 'string' && /^https?:/u.test(reqUrl)) {
        const reqOrigin = new URL(reqUrl).origin
        if (currentOrigin && reqOrigin !== currentOrigin) {
          events.externalRequests.push(reqUrl)
        }
      }
    }
    if (event.method === 'Network.responseReceived' && event.params?.response?.status >= 400) {
      events.httpErrors.push({ status: event.params.response.status, url: event.params.response.url })
    }
  })

  const origCdp = cdp
  const wrappedCdp = (method, params) => {
    if (method === 'Page.navigate' && params?.url) {
      try {
        currentOrigin = new URL(params.url).origin
      } catch {}
    }
    return origCdp(method, params)
  }

  return { child: proc, socket: ws, cdp: wrappedCdp, events }
}

async function navigateAndWait(cdp, url, timeoutMs) {
  const nav = await cdp('Page.navigate', { url })
  if (nav?.result?.errorText) throw new Error(`Navigation failed: ${nav.result.errorText}`)
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const res = await cdp('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true })
    if (res?.result?.result?.value === 'complete') return
    await sleep(50)
  }
  throw new Error(`Navigation to ${url} timed out after ${timeoutMs}ms`)
}

async function waitForTarget(port, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
      const page = targets.find((t) => t.type === 'page')
      if (page) return page
    } catch {}
    await sleep(100)
  }
  throw new Error('Chrome did not expose a page target.')
}

function createCdpClient(ws, onEvent) {
  let nextId = 0
  const pending = new Map()
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data))
    if (!msg.id) return onEvent(msg)
    const req = pending.get(msg.id)
    if (!req) return
    pending.delete(msg.id)
    msg.error ? req.reject(new Error(msg.error.message)) : req.resolve(msg)
  })
  return (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++nextId
      pending.set(id, { resolve: res, reject: rej })
      ws.send(JSON.stringify({ id, method, params }))
    })
}

function withTimeout(promise, ms, msg) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(msg)), ms)
    void promise.then(
      (v) => {
        clearTimeout(t)
        res(v)
      },
      (e) => {
        clearTimeout(t)
        rej(e)
      },
    )
  })
}

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms))
}

async function waitForChildClose(proc) {
  if (proc.exitCode !== null || proc.signalCode !== null) return
  await new Promise((res) => {
    const t = setTimeout(() => {
      proc.kill('SIGKILL')
      res()
    }, 2_000)
    proc.once('close', () => {
      clearTimeout(t)
      res()
    })
  })
}

async function createHeicFixture() {
  if (process.platform !== 'darwin') return null
  const dir = await mkdtemp(join(tmpdir(), 'without-heic-fixture-'))
  const source = join(distRoot, 'pwa-192.png')
  const target = join(dir, 'fixture.heic')
  try {
    const out = spawnSync('/usr/bin/sips', ['-s', 'format', 'heic', source, '--out', target], { encoding: 'utf8' })
    if (out.status !== 0) {
      await rm(dir, { recursive: true, force: true })
      return null
    }
    return { dir, bytes: await readFile(target) }
  } catch {
    await rm(dir, { recursive: true, force: true })
    return null
  }
}
