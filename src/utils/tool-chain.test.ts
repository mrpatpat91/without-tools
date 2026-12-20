import { describe, expect, it } from 'vitest'
import { suggestChainTools } from './tool-chain'

const ALL_TOOLS = [
  'shrink',
  'exif',
  'wm',
  'social',
  'img2pdf',
  'upscale',
  'background',
  'convert',
  'pdfcompress',
  'sign',
  'pdfpassword',
  'redact',
  'pdfwatermark',
  'pdfnumbers',
  'ocr',
  'pdfa',
  'pdfsplit',
  'audioprocess',
  'voice',
  'videocompress',
  'videotrim',
  'videomute',
  'videogif',
  'videosocial',
  'videoaudio',
  'csv',
  'tableconvert',
  'jsonformat',
  'yamljson',
  'diff',
  'wordcount',
  'mdpdf',
  'regextester',
] as const

describe('tool-chain', () => {
  it('suggests logical next tools for image outputs and never includes currentToolId', () => {
    const suggestions = suggestChainTools('shrink', 'photo.webp', 'image/webp', ALL_TOOLS)
    expect(suggestions).toHaveLength(4)
    expect(suggestions.map((s) => s.toolId)).toEqual(['exif', 'wm', 'social', 'img2pdf'])
    expect(suggestions.every((s) => s.toolId !== 'shrink')).toBe(true)
    expect(suggestions.every((s) => s.kind === 'image')).toBe(true)
  })

  it('suggests logical next tools for PDF outputs and excludes currentToolId', () => {
    const suggestions = suggestChainTools('pdfcompress', 'contract.pdf', 'application/pdf', ALL_TOOLS)
    expect(suggestions.map((s) => s.toolId)).toEqual(['sign', 'pdfpassword', 'redact', 'pdfwatermark'])
    expect(suggestions.every((s) => s.toolId !== 'pdfcompress')).toBe(true)
  })

  it('suggests audio, video, table, and text chains accurately', () => {
    expect(suggestChainTools('videoaudio', 'track.mp3', 'audio/mpeg', ALL_TOOLS).map((s) => s.toolId)).toEqual([
      'audioprocess',
      'voice',
    ])

    expect(suggestChainTools('videoconvert', 'clip.mp4', 'video/mp4', ALL_TOOLS).map((s) => s.toolId)).toEqual([
      'videocompress',
      'videotrim',
      'videomute',
      'videogif',
    ])

    expect(suggestChainTools('tablemerge', 'report.csv', 'text/csv', ALL_TOOLS).map((s) => s.toolId)).toEqual([
      'csv',
      'tableconvert',
      'diff',
      'jsonformat',
    ])

    expect(suggestChainTools('tableconvert', 'data.json', 'application/json', ALL_TOOLS).map((s) => s.toolId)).toEqual([
      'jsonformat',
      'yamljson',
      'diff',
    ])

    expect(suggestChainTools('voice', 'transcript.txt', 'text/plain', ALL_TOOLS).map((s) => s.toolId)).toEqual([
      'wordcount',
      'mdpdf',
      'diff',
      'regextester',
    ])
  })

  it('filters strictly by availableToolIds and returns empty for unknown formats', () => {
    const partial = suggestChainTools('convert', 'image.png', 'image/png', ['exif', 'img2pdf'])
    expect(partial.map((s) => s.toolId)).toEqual(['exif', 'img2pdf'])

    const unknown = suggestChainTools('convert', 'archive.bin', 'application/octet-stream', ALL_TOOLS)
    expect(unknown).toEqual([])
  })
})
