import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const source = await readFile(new URL('../src/tools/sign.ts', import.meta.url), 'utf8')

describe('PDF-sign preview lifecycle and accessible placement controls', () => {
  it('awaits PDF.js destruction before reading the worker input and cancels stale renders', () => {
    const destroy = source.indexOf('await clearPdfPreview()')
    const transfer = source.indexOf('pdf: await exportedPdf.arrayBuffer()')

    expect(destroy).toBeGreaterThan(-1)
    expect(transfer).toBeGreaterThan(destroy)
    expect(source).toContain('const renderController = new AbortController()')
    expect(source).toContain('renderPdfPage(page, 900, renderController.signal)')
    expect(source).toContain('pdfPreviewRenderController?.abort()')
    expect(source).not.toContain('pdfPreviewCanvas')
    expect(source).toContain('finally {\n        releaseCanvas(canvas)')
  })

  it('keeps the resize handle pointer-only and exposes a labelled percentage control', () => {
    expect(source).toContain('<span class="sign-pdf-resize" id="sign-pdf-resize" aria-hidden="true"></span>')
    expect(source).not.toContain('<button class="sign-pdf-resize"')
    expect(source).toContain('sizeInput.setAttribute(\'aria-valuetext\', sizeOutput.value)')
  })

  it('requires explicit independent opt-in for date and location and snapshots them before asynchronous signing', () => {
    expect(source).toContain('<input id="sign-date-enabled" type="checkbox">')
    expect(source).toContain('<input id="sign-location-enabled" type="checkbox">')
    expect(source).toContain('const exportedTextOverlays: PdfSignTextOverlay[] = []')
    expect(source).toContain('textOverlays: exportedTextOverlays')
    expect(source.indexOf('const exportedTextOverlays')).toBeLessThan(source.indexOf('await clearPdfPreview()'))
    expect(source).toContain("if (!enabled) continue")
  })

  it('uses the exact inline worker font in the preview and fails closed until it is loaded', () => {
    expect(source).toContain('new FontFace(PDF_SIGN_PREVIEW_FONT_FAMILY, pdfSignFontArrayBuffer()')
    expect(source).toContain('document.fonts.add(textPreviewFont)')
    expect(source).toContain('textPreviewFont.status !== \'loaded\'')
    expect(source).toContain('!textPreviewFontReady || textPreviewFontFailed')
    expect(source).toContain('document.fonts.delete(textPreviewFont)')
    expect(source).toContain('context.textBaseline = \'alphabetic\'')
    expect(source).toContain("context.fontKerning = 'none'")
    expect(source).toContain('-metrics.inkMinXAtSizeOne * fontSize')
    expect(source).toContain('metrics.inkMaxYAtSizeOne * fontSize')
    expect(source).toContain('drawPdfSignTextGlyphPaths(context, text, fontSize, originX, baseline)')
    expect(source).toContain('<canvas class="sign-text-value"')
  })

  it('uses roving focus so keyboard edits always match the visibly selected layer', () => {
    expect(source).toContain("pdfOverlay.tabIndex = selectedLayer === 'signature'")
    expect(source).toContain('element.tabIndex = selectedLayer === kind')
    expect(source).toContain("pdfOverlay.dataset.selected = String(selectedLayer === 'signature')")
    expect(source).toContain("selectSignature.setAttribute('aria-pressed', String(selectedLayer === 'signature'))")
    expect(source).toContain("pdfOverlay.addEventListener('focus'")
    expect(source).toContain("selectedLayer !== 'signature'")
    expect(source).toContain('selectedLayer !== kind')
  })

  it('uses actual upright CropBox dimensions and surfaces an explicit cannot-fit validation', () => {
    expect(source).toContain('previewVisiblePage = { width: viewport.width, height: viewport.height }')
    expect(source).toContain('error instanceof PdfSignTextFitError')
    expect(source).toContain('input.setCustomValidity(copy.textCannotFit)')
  })
})
