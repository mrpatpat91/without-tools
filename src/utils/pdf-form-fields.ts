import { PDFDropdown, PDFOptionList, PDFRadioGroup } from 'pdf-lib'

export type ChoiceField = PDFDropdown | PDFOptionList | PDFRadioGroup

export interface ChoiceFieldState {
  options: string[]
  selected: string[]
  multiple: boolean
  list: boolean
}

export function readChoiceField(field: ChoiceField): ChoiceFieldState {
  if (field instanceof PDFRadioGroup) {
    const selected = field.getSelected()
    return { options: field.getOptions(), selected: selected ? [selected] : [], multiple: false, list: false }
  }
  return {
    options: field.getOptions(),
    selected: field.getSelected(),
    multiple: field.isMultiselect(),
    list: field instanceof PDFOptionList,
  }
}

export function applyChoiceSelection(field: ChoiceField, selected: string[]): void {
  if (!selected.length) field.clear()
  else if (field instanceof PDFRadioGroup) field.select(selected[0])
  else field.select(selected)
}
