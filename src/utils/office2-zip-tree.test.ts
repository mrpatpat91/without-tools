import { describe, expect, it } from 'vitest'
import {
  buildZipTree,
  collectFolderEntryIds,
  normalizeArchiveRelativePath,
  uniqueArchiveRelativePaths,
} from './office2-zip-tree'

describe('ZIP relative path normalization and tree building', () => {
  it('normalizes relative paths and strips traversal or control segments', () => {
    expect(normalizeArchiveRelativePath('/docs/../notes/./hello.txt')).toBe('docs/notes/hello.txt')
    expect(normalizeArchiveRelativePath('folder\\sub\\file\u0000.pdf')).toBe('folder/sub/file.pdf')
  })

  it('keeps webkitRelativePath structure and deduplicates collisions per folder', () => {
    const paths = uniqueArchiveRelativePaths([
      { name: 'a.txt', webkitRelativePath: 'project/docs/a.txt' },
      { name: 'a.txt', webkitRelativePath: 'project/docs/A.txt' },
      { name: 'a.txt', webkitRelativePath: 'project/src/a.txt' },
      { name: 'plain.txt', webkitRelativePath: '' },
    ])
    expect(paths).toEqual([
      'project/docs/a.txt',
      'project/docs/A (2).txt',
      'project/src/a.txt',
      'plain.txt',
    ])
  })

  it('builds a sorted hierarchical tree with aggregated file counts and byte totals', () => {
    const tree = buildZipTree([
      { id: 0, archivePath: 'src/utils/b.ts', size: 200 },
      { id: 1, archivePath: 'src/utils/a.ts', size: 100 },
      { id: 2, archivePath: 'README.md', size: 50 },
      { id: 3, archivePath: 'docs/guide.md', size: 300 },
    ])

    expect(tree.totalFiles).toBe(4)
    expect(tree.totalBytes).toBe(650)
    expect(tree.folders.map((folder) => folder.name)).toEqual(['docs', 'src'])
    expect(tree.files.map((file) => file.name)).toEqual(['README.md'])
    const srcFolder = tree.folders[1]
    expect(srcFolder.totalFiles).toBe(2)
    expect(srcFolder.totalBytes).toBe(300)
    expect(srcFolder.folders[0].files.map((file) => file.name)).toEqual(['a.ts', 'b.ts'])
    expect(collectFolderEntryIds(srcFolder)).toEqual([1, 0])
  })
})
