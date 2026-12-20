import { PDFDocument, PDFName } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import {
  SAMPLE_CLAUDE_TEXT_DE,
  SAMPLE_CLAUDE_TEXT_EN,
  analyzeImagePixels,
  auditTextStylometry,
  computeNgramDisruption,
  createSyntheticC2paSamplePng,
  createSyntheticC2paSampleSvg,
  findSurvivingNgramRanges,
  getHighlightedTokens,
  perturbTokenChain,
  renderForensicView,
  runLocalAiRewrite,
  scanFileProvenance,
  scrubPixelWatermarks,
  stripFileProvenance,
  stripPdfProvenance,
  stripSvgProvenance,
} from './ai-watermark'

describe('ai-watermark V2 stylometry, invisible watermarks & 4-gram disruption', () => {
  it('audits EN and DE Claude-style samples as high-ai-cadence with clichés and em-dashes', () => {
    const en = auditTextStylometry(SAMPLE_CLAUDE_TEXT_EN, 'en')
    expect(en.wordCount).toBeGreaterThan(80)
    expect(en.emDashCount).toBeGreaterThanOrEqual(3)
    expect(en.clicheMatches.length).toBeGreaterThanOrEqual(5)
    expect(en.badge).toBe('high-ai-cadence')

    const de = auditTextStylometry(SAMPLE_CLAUDE_TEXT_DE, 'de')
    expect(de.wordCount).toBeGreaterThan(75)
    expect(de.emDashCount).toBeGreaterThanOrEqual(3)
    expect(de.clicheMatches.length).toBeGreaterThanOrEqual(5)
    expect(de.badge).toBe('high-ai-cadence')
  })

  it('detects all 4 hidden/typographic watermark families (ZW/bidi, SneakyBits VS, Tag block, U+202F, homoglyphs) and scrubs them', () => {
    // 3 zero-width/bidi (\u200B, \uFEFF, \u2060)
    const zw = 'Hello\u200B world\uFEFF — this is a crucial\u2060 test.'
    const zwAudit = auditTextStylometry(zw, 'en')
    expect(zwAudit.hiddenUnicodeCount).toBe(3)
    expect(zwAudit.zeroWidthCount).toBe(3)

    const zwRes = perturbTokenChain(zw, { locale: 'en', intensity: 'balanced', seed: 1 })
    expect(zwRes.removedHiddenChars).toBe(3)
    expect(zwRes.afterAudit.hiddenUnicodeCount).toBe(0)
    expect(zwRes.rewrittenText).not.toMatch(/[\u200B-\u200F\u2060-\u206F\uFEFF]/)

    // SneakyBits Variation Selectors (\uFE00, \uFE0F, \u{E0100}, \u{E0105}),
    // Tag block (\u{E0020}, \u{E0061}, \u{E007E}),
    // GPT/o3 Narrow No-Break Space (\u202F) & Thin Space (\u2009),
    // Mixed Cyrillic homoglyphs ('а' U+0430, 'е' U+0435, 'о' U+043E) inside Latin words!
    const sneaky =
      'T\uFE00e\uFE0Fs\u{E0100}t\u{E0105}\u202Fdata\u{E0020}\u{E0061}\u{E007E} with\u2009p\u0430ssw\u043Erd\u00AD and r\u0435cord.'
    const audit = auditTextStylometry(sneaky, 'en')
    expect(audit.variationSelectorCount).toBe(4)
    expect(audit.tagBlockCount).toBe(3)
    expect(audit.zeroWidthCount).toBe(1) // soft hyphen \u00AD
    expect(audit.hiddenUnicodeCount).toBe(8)
    expect(audit.unusualSpaceCount).toBe(2) // \u202F and \u2009
    expect(audit.homoglyphCount).toBe(3) // а, о, е
    expect(audit.badge).toBe('high-ai-cadence')

    const cleaned = perturbTokenChain(sneaky, { locale: 'en', intensity: 'subtle', seed: 1 })
    expect(cleaned.removedVariationSelectors).toBe(4)
    expect(cleaned.removedTagChars).toBe(3)
    expect(cleaned.normalizedSpaces).toBe(2)
    expect(cleaned.normalizedHomoglyphs).toBe(3)
    expect(cleaned.afterAudit.hiddenUnicodeCount).toBe(0)
    expect(cleaned.afterAudit.variationSelectorCount).toBe(0)
    expect(cleaned.afterAudit.tagBlockCount).toBe(0)
    expect(cleaned.afterAudit.unusualSpaceCount).toBe(0)
    expect(cleaned.afterAudit.homoglyphCount).toBe(0)
    expect(cleaned.rewrittenText).toContain('password')
    expect(cleaned.rewrittenText).toContain('record')
    expect(cleaned.rewrittenText).not.toMatch(/[\uFE00-\uFE0F\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}\u202F\u2009\u00AD]/u)
  })

  it('achieves >= 60% 4-gram disruption on arbitrary dry EN legal, medical, and CS prose while preserving code, URLs, paths, and numbers', () => {
    const enLegal =
      'Each party shall maintain the strict confidentiality of all written documents and financial records provided prior to termination of this agreement. In the event that a material breach occurs, the affected party must submit formal written notice within 14 days and may seek reasonable damages under the governing statute. In accordance with Section 8.2, no amendment or waiver is valid unless signed by both parties, and any dispute arising from these obligations shall be resolved through binding arbitration.'

    const enMedical =
      'Patients receiving the daily oral dosage of 50mg were monitored at baseline and at 12 weeks to evaluate clinical efficacy and adverse symptoms. The randomized cohort study indicated that elevated inflammatory markers were significantly reduced in the treatment group compared with standard care, while minor gastrointestinal side effects remained temporary. Clinicians are required to review kidney function results prior to increasing the dose and to report any severe reactions immediately to the safety committee.'

    const enCs =
      'The distributed storage system executes write queries across 3 consensus nodes in order to maintain consistent state during partial network failures. When incoming request latency exceeds 250ms, the scheduler automatically routes traffic through `/var/log/cluster/proxy.conf` using `retryPolicy = "exponential"` at https://docs.internal.dev/v2/raft?timeout=250. Subsequent benchmark metrics confirm that memory utilization remains stable under high throughput while preventing packet drops across worker threads.'

    const enCasual =
      'Yesterday morning we drove out to the coast because the weather forecast promised clear skies and light wind after three straight days of heavy rain. Even though the parking lot near the harbor was already crowded by ten, we found a quiet trail along the cliffs where local hikers walk their dogs every weekend. By the afternoon everyone felt hungry, so we stopped at a small bakery in town and grabbed warm bread before heading back home.'

    for (const sample of [enLegal, enMedical, enCs, enCasual]) {
      const res = perturbTokenChain(sample, { locale: 'en', intensity: 'deep', seed: 1 })
      expect(res.disruption.n).toBe(4)
      expect(res.disruption.disruptedPercent).toBeGreaterThanOrEqual(60)
      expect(res.disruption.status).toBe('broken')
    }

    const csRes = perturbTokenChain(enCs, { locale: 'en', intensity: 'deep', seed: 1 })
    expect(csRes.rewrittenText).toContain('250ms')
    expect(csRes.rewrittenText).toContain('`/var/log/cluster/proxy.conf`')
    expect(csRes.rewrittenText).toContain('`retryPolicy = "exponential"`')
    expect(csRes.rewrittenText).toContain('https://docs.internal.dev/v2/raft?timeout=250')

    // Also verify fenced code block protection
    const withFence =
      'The server validates incoming requests before storing data.\n```ts\nconst essential = "crucial";\nreturn require(42);\n```\nAdditional metrics confirm that latency remains low.'
    const fenceRes = perturbTokenChain(withFence, { locale: 'en', intensity: 'deep', seed: 2 })
    expect(fenceRes.rewrittenText).toContain('```ts\nconst essential = "crucial";\nreturn require(42);\n```')
  })

  it('achieves >= 60% 4-gram disruption on arbitrary dry DE legal, medical, and CS prose with grammatical integrity', () => {
    const deLegal =
      'Jede Partei verpflichtet sich, sämtliche vertraulichen Dokumente und geschäftlichen Informationen im Rahmen der Vereinbarung sorgfältig zu schützen. Für den Fall, dass ein schwerwiegender Verstoß gegen wesentliche Pflichten auftritt, muss die betroffene Seite unverzüglich eine schriftliche Mitteilung innerhalb von 14 Tagen übermitteln. Änderungen dieser Regelung sind ausschließlich mit ausdrücklicher Zustimmung beider Parteien gültig, und bestehende Ansprüche bleiben aufgrund der gesetzlichen Vorschriften unberührt.'

    const deMedical =
      'In der klinischen Studie wurden die Symptome und Laborwerte der Gruppe über einen Zeitraum von 12 Wochen regelmäßig überwacht, um die Wirksamkeit der täglichen Dosierung von 40mg zu bewerten. Die Ergebnisse zeigen deutlich, dass die Behandlung erhebliche Verbesserungen ermöglicht, während leichte Nebenwirkungen lediglich vorübergehend auftreten. Bei einer Verschlechterung des Befundes muss die Dosis sofort angepasst und eine zusätzliche Untersuchung durchgeführt werden.'

    const deCs =
      'Die verteilte Anwendung verarbeitet eingehende Anfragen parallel über 4 Knoten, um eine geringe Latenz und hohe Sicherheit zu gewährleisten. Das System ist in der Lage, fehlerhafte Konfigurationen automatisch zu erkennen und kritische Daten über `config/cluster.yaml` bei https://intern.example.de/docs/v3/sync zuverlässig zu speichern. Regelmäßige Prüfungen der Schnittstelle und der Berechtigungen verhindern Ausfälle und verbessern die Leistung der gesamten Komponente dauerhaft.'

    const deCasual =
      'Gestern Morgen sind wir früh an den See gefahren, weil der Wetterbericht nach Tagen voller Regen endlich Sonne und wenig Wind angekündigt hatte. Obwohl der kleine Parkplatz am Ufer schon um neun ziemlich voll war, fanden wir einen ruhigen Weg durch den Wald, auf dem viele Menschen am Wochenende spazieren gehen. Am Nachmittag bekamen alle Hunger, weshalb wir in einer Bäckerei im Dorf frisches Brot kauften und danach entspannt nach Hause fuhren.'

    for (const sample of [deLegal, deMedical, deCs, deCasual]) {
      const res = perturbTokenChain(sample, { locale: 'de', intensity: 'deep', seed: 1 })
      expect(res.disruption.n).toBe(4)
      expect(res.disruption.disruptedPercent).toBeGreaterThanOrEqual(60)
      expect(res.disruption.status).toBe('broken')
    }

    const deCsRes = perturbTokenChain(deCs, { locale: 'de', intensity: 'deep', seed: 1 })
    expect(deCsRes.rewrittenText).toContain('`config/cluster.yaml`')
    expect(deCsRes.rewrittenText).toContain('https://intern.example.de/docs/v3/sync')
    expect(deCsRes.rewrittenText).toContain('4')
  })

  it('passes adversarial EN/DE POS, passive-participle, case, and mixed-script vs standalone Cyrillic/Greek regression checks', () => {
    const deLegal =
      'Der Vermieter haftet nach den gesetzlichen Bestimmungen unbeschränkt für Schäden aus der Verletzung des Lebens, des Körpers oder der Gesundheit, die auf einer fahrlässigen Pflichtverletzung beruhen. Bei leicht fahrlässiger Verletzung wesentlicher Vertragspflichten ist die Haftung jedoch der Höhe nach auf den typischerweise vorhersehbaren Schaden begrenzt. Der Mieter ist verpflichtet, erkennbare Mängel der Mietsache unverzüglich anzuzeigen, damit Folgeschäden vermieden werden können. Unterbleibt diese Anzeige schuldhaft, kann der Mieter weder Minderung verlangen noch Schadensersatz geltend machen, sofern dem Vermieter dadurch die Abhilfe unmöglich war.'
    const deTech =
      'Der Authentifizierungsdienst validiert eingehende JWT-Signaturen gegen den lokalen Schlüsselcache in `/etc/auth/jwks.json` und verwirft abgelaufene Token nach exakt 300 Sekunden. Wenn ein Client die Rate-Limit-Schwelle von 120 Anfragen pro Minute am Endpunkt https://api.service.de/v4/tokens?strict=true überschreitet, antwortet das Gateway mit dem Statuscode `429 Too Many Requests` und dem Header `Retry-After: 60`. Alle fehlgeschlagenen Zugriffe werden strukturiert protokolliert, damit Anomalien bei wiederholten Fehlversuchen zeitnah ausgewertet werden können.'
    const enArch =
      'Zero-trust service meshes enforce mutual TLS authentication between every microservice so that compromised containers cannot inspect lateral network traffic. Before a gateway forwards an incoming payload to downstream workers, it verifies short-lived cryptographic certificates issued by the internal authority and checks role-based access policies. Because key rotation runs every 15 minutes without dropping active connections, security teams can limit blast radius while keeping deployment pipelines predictable and easy to audit.'
    const enBiomed =
      'Mitochondrial dysfunction accelerates cellular senescence by increasing reactive oxygen species and impairing oxidative phosphorylation in aging skeletal muscle fibers. In this prospective observational study of 184 adults aged 60 to 82 years, endurance training over 24 weeks increased respiratory chain complex activity and lowered circulating interleukin-6 concentrations. Although baseline variance remained substantial across participants, regular aerobic exercise consistently improved insulin sensitivity without causing serious musculoskeletal complications.'
    const mixedHomoglyph =
      'Security reviewers flagged a spoofed domain p\u0430ypal.com and an altered brand name Cl\u0430ude inside the phishing report, where Cyrillic lookalikes replaced Latin vowels. By contrast, legitimate standalone Cyrillic terms like привет and Москва, as well as Greek words like αλφα and επιστήμη, must remain completely untouched because they are genuine foreign-script words rather than mixed-script attacks. Even in a quoted Russian phrase such as "Она сказала, а он ответил", standalone Cyrillic characters belong to their native script.'

    for (const seed of [1, 2, 3]) {
      const rDeLegal = perturbTokenChain(deLegal, { locale: 'de', intensity: 'deep', seed })
      expect(rDeLegal.disruption.disruptedPercent).toBeGreaterThanOrEqual(60)
      expect(rDeLegal.rewrittenText).not.toContain('vermeidet werden')

      const rDeTech = perturbTokenChain(deTech, { locale: 'de', intensity: 'deep', seed })
      expect(rDeTech.disruption.disruptedPercent).toBeGreaterThanOrEqual(60)
      expect(rDeTech.rewrittenText).not.toContain('prüft werden')
      expect(rDeTech.rewrittenText).toContain('`/etc/auth/jwks.json`')
      expect(rDeTech.rewrittenText).toContain('https://api.service.de/v4/tokens?strict=true')
      expect(rDeTech.rewrittenText).toContain('`429 Too Many Requests`')

      const rEnArch = perturbTokenChain(enArch, { locale: 'en', intensity: 'deep', seed })
      expect(rEnArch.disruption.disruptedPercent).toBeGreaterThanOrEqual(60)
      expect(rEnArch.rewrittenText).toContain('Before a gateway')
      expect(rEnArch.rewrittenText).toContain('every 15 minutes')

      const rEnBiomed = perturbTokenChain(enBiomed, { locale: 'en', intensity: 'deep', seed })
      expect(rEnBiomed.disruption.disruptedPercent).toBeGreaterThanOrEqual(60)
      expect(rEnBiomed.rewrittenText).toContain('respiratory chain complex activity')

      const rMixed = perturbTokenChain(mixedHomoglyph, { locale: 'en', intensity: 'deep', seed })
      expect(rMixed.disruption.disruptedPercent).toBeGreaterThanOrEqual(60)
      expect(rMixed.normalizedHomoglyphs).toBe(2)
      expect(rMixed.rewrittenText).toContain('paypal.com')
      expect(rMixed.rewrittenText).toContain('Claude')
      expect(rMixed.rewrittenText).not.toContain('phishing disclose')
      // Standalone Cyrillic/Greek & quoted Russian conjunction 'а' (U+0430) MUST stay intact
      expect(rMixed.rewrittenText).toContain('привет')
      expect(rMixed.rewrittenText).toContain('Москва')
      expect(rMixed.rewrittenText).toContain('αλφα')
      expect(rMixed.rewrittenText).toContain('επιστήμη')
      expect(rMixed.rewrittenText).toContain('"Она сказала, \u0430 он ответил"')
    }
  })

  it('achieves >= 60% 4-gram disruption on EN and DE samples at deep intensity and highlights surviving 4-gram islands', () => {
    const enRes = perturbTokenChain(SAMPLE_CLAUDE_TEXT_EN, {
      locale: 'en',
      intensity: 'deep',
      seed: 1,
    })
    expect(enRes.disruption.n).toBe(4)
    expect(enRes.disruption.disruptedPercent).toBeGreaterThanOrEqual(60)
    expect(enRes.emDashesReplaced).toBeGreaterThanOrEqual(3)

    const enResSeed2 = perturbTokenChain(SAMPLE_CLAUDE_TEXT_EN, {
      locale: 'en',
      intensity: 'deep',
      seed: 2,
    })
    expect(enResSeed2.rewrittenText).not.toBe(enRes.rewrittenText)

    const deRes = perturbTokenChain(SAMPLE_CLAUDE_TEXT_DE, {
      locale: 'de',
      intensity: 'deep',
      seed: 1,
    })
    expect(deRes.disruption.n).toBe(4)
    expect(deRes.disruption.disruptedPercent).toBeGreaterThanOrEqual(60)

    const orig = 'alpha beta gamma delta epsilon zeta eta theta'
    const partial = 'alpha beta gamma delta changed zeta eta theta'
    const ranges = findSurvivingNgramRanges(orig, partial, 4)
    expect(ranges.length).toBe(1)
    expect(ranges[0].tokenCount).toBe(4)
    const segments = getHighlightedTokens(orig, partial, 4)
    expect(segments.some((s) => s.intactWindow && s.text.includes('alpha beta gamma delta'))).toBe(true)
    expect(segments.map((s) => s.text).join('')).toBe(partial)
  })

  it('falls back to 3-gram or 2-gram on short inputs in computeNgramDisruption', () => {
    const shortRes = computeNgramDisruption('one two three four', 'one two five six', 4)
    expect(shortRes.n).toBe(2)
    expect(shortRes.totalNgrams).toBe(3)
    expect(shortRes.brokenNgrams).toBe(2)
    expect(shortRes.status).toBe('broken')
  })

  it('falls back to deterministic perturber in < 1s when Chrome LanguageModel/Rewriter hangs', async () => {
    const hangingScope = {
      Rewriter: {
        availability: () => new Promise<string>(() => {}),
        create: () => new Promise(() => {}),
      },
    }
    const start = Date.now()
    const res = await runLocalAiRewrite(SAMPLE_CLAUDE_TEXT_EN, {
      locale: 'en',
      intensity: 'balanced',
      seed: 1,
      scope: hangingScope,
    })
    const elapsed = Date.now() - start
    expect(elapsed).toBeLessThan(2500)
    expect(res.engine).toBe('local-perturber')
    expect(res.disruption.disruptedPercent).toBeGreaterThan(30)
  })
})

describe('ai-watermark V2 pixel/LSB forensics, X-Ray views & deep pixel scrubbing', () => {
  it('detects injected LSB steganography + alpha watermark anomaly, generates X-Ray views, and wipes them with PSNR >= 36 dB', () => {
    const width = 64
    const height = 64
    const data = new Uint8ClampedArray(width * height * 4)

    // Smooth gradient base image (all even channel values + hidden near-opaque alpha pixels)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const off = (y * width + x) * 4
        data[off] = (x * 4) & 0xfe
        data[off + 1] = (y * 4) & 0xfe
        data[off + 2] = (128 + ((x + y) % 64)) & 0xfe
        data[off + 3] = y < 4 ? 254 : 255 // hidden alpha watermark in top 4 rows
      }
    }

    // Inject hidden ASCII payload into R0/G0/B0 bitstream
    const secret = 'AI_WATERMARK_ID=CLAUDE-2026-SECRET-KEY\0'
    const bits: number[] = []
    for (let i = 0; i < secret.length; i++) {
      const code = secret.charCodeAt(i)
      for (let b = 7; b >= 0; b--) bits.push((code >>> b) & 1)
    }
    let bitIdx = 0
    for (let i = 0; i < data.length && bitIdx < bits.length; i += 4) {
      data[i] = (data[i] & 0xfe) | bits[bitIdx++]
      if (bitIdx < bits.length) data[i + 1] = (data[i + 1] & 0xfe) | bits[bitIdx++]
      if (bitIdx < bits.length) data[i + 2] = (data[i + 2] & 0xfe) | bits[bitIdx++]
    }

    const dirtyImage = { data, width, height, colorSpace: 'srgb' } as ImageData
    const before = analyzeImagePixels(dirtyImage)
    expect(before.suspicious).toBe(true)
    expect(before.hiddenAsciiPayload).toContain('AI_WATERMARK_ID=CLAUDE-2026')
    expect(before.hasAlphaWatermarkAnomaly).toBe(true)

    // Verify Forensic X-Ray views render expected dimensions and non-empty data
    const lsbView = renderForensicView(dirtyImage, 'lsb-xray')
    expect(lsbView.width).toBe(width)
    expect(lsbView.height).toBe(height)
    expect(lsbView.data[3]).toBe(255)

    const resView = renderForensicView(dirtyImage, 'residual-xray')
    expect(resView.width).toBe(width)
    expect(resView.height).toBe(height)

    // Scrub pixel watermarks and verify complete removal + high PSNR
    const scrubbed = scrubPixelWatermarks(dirtyImage, 42)
    expect(scrubbed.psnrDb).toBeGreaterThanOrEqual(36)

    const after = analyzeImagePixels(scrubbed.cleaned)
    expect(after.hiddenAsciiPayload).toBeNull()
    expect(after.hasAlphaWatermarkAnomaly).toBe(false)
    expect(after.lsbBalanceDeviation).toBeLessThan(0.08)
    expect(after.suspicious).toBe(false)
  })

  it('does not false-flag 1x1, 2x2, solid white/black, crisp UI screenshots, or clean noisy photos, and keeps PSNR >= 36 dB', () => {
    const makeSolid = (w: number, h: number, r: number, g: number, b: number) => {
      const data = new Uint8ClampedArray(w * h * 4)
      for (let i = 0; i < w * h; i++) {
        data[i * 4] = r
        data[i * 4 + 1] = g
        data[i * 4 + 2] = b
        data[i * 4 + 3] = 255
      }
      return { data, width: w, height: h, colorSpace: 'srgb' } as ImageData
    }

    const uiData = new Uint8ClampedArray(128 * 128 * 4)
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const off = (y * 128 + x) * 4
        let r = 255
        let g = 255
        let b = 255
        if (y < 20) {
          r = 30
          g = 41
          b = 59
        } else if (x >= 20 && x < 100 && y >= 40 && y < 70) {
          r = 0
          g = 0
          b = 0
        }
        uiData[off] = r
        uiData[off + 1] = g
        uiData[off + 2] = b
        uiData[off + 3] = 255
      }
    }
    const uiScreenshot = { data: uiData, width: 128, height: 128, colorSpace: 'srgb' } as ImageData

    const photoData = new Uint8ClampedArray(128 * 128 * 4)
    let state = 1234567
    const nextRand = () => {
      state = (state * 1664525 + 1013904223) >>> 0
      return state / 4294967296
    }
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const off = (y * 128 + x) * 4
        photoData[off] = Math.min(255, Math.max(0, Math.round(80 + (x / 128) * 120 + (nextRand() - 0.5) * 16)))
        photoData[off + 1] = Math.min(255, Math.max(0, Math.round(60 + (y / 128) * 130 + (nextRand() - 0.5) * 16)))
        photoData[off + 2] = Math.min(255, Math.max(0, Math.round(100 + ((x + y) / 256) * 90 + (nextRand() - 0.5) * 16)))
        photoData[off + 3] = 255
      }
    }
    const cleanPhoto = { data: photoData, width: 128, height: 128, colorSpace: 'srgb' } as ImageData

    for (const img of [
      makeSolid(1, 1, 255, 255, 255),
      makeSolid(2, 2, 255, 255, 255),
      makeSolid(64, 64, 255, 255, 255),
      makeSolid(64, 64, 0, 0, 0),
      uiScreenshot,
      cleanPhoto,
    ]) {
      const before = analyzeImagePixels(img)
      expect(before.suspicious).toBe(false)
      expect(before.reasons).toHaveLength(0)

      const lsb = renderForensicView(img, 'lsb-xray')
      const res = renderForensicView(img, 'residual-xray')
      expect(lsb.width).toBe(img.width)
      expect(res.height).toBe(img.height)

      const scrubbed = scrubPixelWatermarks(img, 7)
      expect(scrubbed.psnrDb).toBeGreaterThanOrEqual(36)
      const after = analyzeImagePixels(scrubbed.cleaned)
      expect(after.suspicious).toBe(false)
    }
  })
})

describe('ai-watermark V2 C2PA, image & PDF binary provenance inspector + stripper', () => {
  it('detects Anthropic C2PA in synthetic PNG and strips it losslessly to 0 C2PA / 0 provenance', () => {
    const samplePng = createSyntheticC2paSamplePng()
    const scan = scanFileProvenance(samplePng, 'sample-c2pa.png')
    expect(scan.format).toBe('png')
    expect(scan.hasC2pa).toBe(true)
    expect(scan.hasAiProvenance).toBe(true)
    expect(scan.detectedSources).toContain('Anthropic / Claude')
    expect(scan.chunks.some((c) => c.chunkType === 'caBX')).toBe(true)
    expect(scan.canStripLosslessly).toBe(true)

    const stripped = stripFileProvenance(samplePng)
    expect(stripped).not.toBeNull()
    expect(stripped!.format).toBe('png')
    expect(stripped!.removedBytes).toBeGreaterThan(50)
    expect(stripped!.verifyScan.hasC2pa).toBe(false)
    expect(stripped!.verifyScan.hasAiProvenance).toBe(false)
    expect(stripped!.verifyScan.hasPromptLeak).toBe(false)
    expect(stripped!.verifyScan.chunks).toHaveLength(0)

    const out = stripped!.cleanedBytes
    expect(out[0]).toBe(0x89)
    expect(out[1]).toBe(0x50)
    expect(out[2]).toBe(0x4e)
    expect(out[3]).toBe(0x47)
    const tail = String.fromCharCode(out[out.length - 8], out[out.length - 7], out[out.length - 6], out[out.length - 5])
    expect(tail).toBe('IEND')
  })

  it('detects Anthropic Producer + XMP c2pa metadata in PDF and wipes it cleanly with stripPdfProvenance', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([400, 300])
    doc.setProducer('Anthropic Claude PDF Exporter')
    doc.setCreator('Claude Desktop')
    doc.setKeywords(['c2pa', 'trainedAlgorithmicMedia'])

    // Attach raw XMP metadata stream with C2PA provenance into Document Catalog
    const xmpXml =
      '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="Anthropic Claude"><c2pa:manifest>c2pa.created trainedAlgorithmicMedia</c2pa:manifest></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
    const xmpStream = doc.context.stream(xmpXml, {
      Type: 'Metadata',
      Subtype: 'XML',
    })
    const xmpRef = doc.context.register(xmpStream)
    doc.catalog.set(PDFName.of('Metadata'), xmpRef)

    const dirtyPdfBytes = new Uint8Array(await doc.save({ useObjectStreams: false }))
    const beforeScan = scanFileProvenance(dirtyPdfBytes, 'report.pdf')
    expect(beforeScan.format).toBe('pdf')
    expect(beforeScan.hasC2pa).toBe(true)
    expect(beforeScan.hasAiProvenance).toBe(true)
    expect(beforeScan.detectedSources).toContain('Anthropic / Claude')
    expect(beforeScan.canStripLosslessly).toBe(true)

    const cleanPdfBytes = await stripPdfProvenance(dirtyPdfBytes)
    const afterScan = scanFileProvenance(cleanPdfBytes, 'report-clean.pdf')
    expect(afterScan.format).toBe('pdf')
    expect(afterScan.hasC2pa).toBe(false)
    expect(afterScan.hasAiProvenance).toBe(false)
    expect(afterScan.hasPromptLeak).toBe(false)
    expect(afterScan.detectedSources).toHaveLength(0)

    // Verify cleaned PDF is still a valid 1-page PDF loadable by pdf-lib with no Producer/Creator
    const reloaded = await PDFDocument.load(cleanPdfBytes, { updateMetadata: false })
    expect(reloaded.getPageCount()).toBe(1)
    expect(reloaded.getProducer()).toBeUndefined()
    expect(reloaded.getCreator()).toBeUndefined()
  })

  it('detects Flate-compressed PDF /ObjStm AI /Info metadata (useObjectStreams: true) and strips it completely', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([400, 300])
    doc.setProducer('Anthropic Claude PDF Exporter')
    doc.setCreator('Claude Desktop')
    doc.setKeywords(['c2pa', 'trainedAlgorithmicMedia'])

    const compressedDirtyPdf = new Uint8Array(await doc.save({ useObjectStreams: true }))
    const before = scanFileProvenance(compressedDirtyPdf, 'compressed.pdf')
    expect(before.format).toBe('pdf')
    expect(before.hasC2pa).toBe(true)
    expect(before.hasAiProvenance).toBe(true)
    expect(before.detectedSources).toContain('Anthropic / Claude')

    const cleaned = await stripPdfProvenance(compressedDirtyPdf)
    const after = scanFileProvenance(cleaned, 'compressed-clean.pdf')
    expect(after.hasC2pa).toBe(false)
    expect(after.hasAiProvenance).toBe(false)
    expect(after.hasPromptLeak).toBe(false)
    expect(after.detectedSources).toHaveLength(0)

    const reloaded = await PDFDocument.load(cleaned, { updateMetadata: false })
    expect(reloaded.getPageCount()).toBe(1)
    expect(reloaded.getProducer()).toBeUndefined()
    expect(reloaded.getCreator()).toBeUndefined()
  })

  it('detects and losslessly strips Anthropic Claude C2PA, metadata, RDF, comments, and data attributes from SVG while preserving vector geometry', () => {
    const sample = createSyntheticC2paSampleSvg()
    const before = scanFileProvenance(sample, 'claude-c2pa-sample.svg')
    expect(before.format).toBe('svg')
    expect(before.hasC2pa).toBe(true)
    expect(before.hasAiProvenance).toBe(true)
    expect(before.canStripLosslessly).toBe(true)
    expect(before.detectedSources).toContain('Anthropic / Claude')
    expect(before.chunks.length).toBeGreaterThanOrEqual(4)

    const stripped = stripSvgProvenance(sample)
    expect(stripped.removedBytes).toBeGreaterThan(200)
    expect(stripped.verifyScan.format).toBe('svg')
    expect(stripped.verifyScan.hasC2pa).toBe(false)
    expect(stripped.verifyScan.hasAiProvenance).toBe(false)
    expect(stripped.verifyScan.hasPromptLeak).toBe(false)
    expect(stripped.verifyScan.detectedSources).toHaveLength(0)

    const outText = new TextDecoder().decode(stripped.cleanedBytes)
    expect(outText).toContain('<rect width="240" height="120" fill="#f3f3ef"/>')
    expect(outText).toContain('viewBox="0 0 240 120"')
    expect(outText).toContain('>WITHOUT.</text>')
    expect(outText).not.toMatch(/c2pa|anthropic|claude|<metadata|rdf:RDF/i)
  })

  it('does not false-flag clean SVGs with benign comments', () => {
    const cleanSvg = new TextEncoder().encode(
      '<!-- brand mark v2 --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M2 12h20"/></svg>',
    )
    const scan = scanFileProvenance(cleanSvg, 'icon.svg')
    expect(scan.format).toBe('svg')
    expect(scan.hasC2pa).toBe(false)
    expect(scan.hasAiProvenance).toBe(false)
    expect(scan.hasPromptLeak).toBe(false)
    expect(scan.chunks).toHaveLength(0)

    const stripped = stripSvgProvenance(cleanSvg)
    const outText = new TextDecoder().decode(stripped.cleanedBytes)
    expect(outText).toContain('<!-- brand mark v2 -->')
    expect(outText).toContain('<path d="M2 12h20"/>')
  })
})
