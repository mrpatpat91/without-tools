import Sortable from 'sortablejs'
import { renderFileList } from './files'

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = items.slice()
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= next.length || to >= next.length || from === to) return next
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

export interface SortableFiles {
  get(): File[]
  /** Replaces the whole list. */
  set(files: File[]): void
  /** Appends files to the end of the list. */
  add(files: File[]): void
  destroy(): void
}

/** File list that can be re-ordered by drag and drop (touch: long press). */
export function createSortableFiles(list: HTMLElement, onChange: (files: File[]) => void): SortableFiles {
  let files: File[] = []
  const sortable = Sortable.create(list, {
    animation: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 120,
    delay: 120,
    delayOnTouchOnly: true,
    touchStartThreshold: 4,
    fallbackTolerance: 4,
    draggable: '.fitem',
    chosenClass: 'dragging',
    onEnd: ({ oldIndex, newIndex }) => {
      if (oldIndex == null || newIndex == null || oldIndex === newIndex) return
      files = moveItem(files, oldIndex, newIndex)
      onChange(files.slice())
    },
  })
  const render = (): void => {
    renderFileList(list, files)
    sortable.option('disabled', files.length < 2)
    onChange(files.slice())
  }
  return {
    get: () => files.slice(),
    set(next) { files = next.slice(); render() },
    add(more) { files = [...files, ...more]; render() },
    destroy() { sortable.destroy() },
  }
}
