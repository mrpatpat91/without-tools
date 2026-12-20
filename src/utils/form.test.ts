import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { applyChoiceSelection, readChoiceField } from './pdf-form-fields'

describe('fillable PDF choice fields', () => {
  it('preserves every selection in a multiselect dropdown', async () => {
    const document = await PDFDocument.create()
    const field = document.getForm().createDropdown('topics')
    field.setOptions(['One', 'Two', 'Three', 'Four'])
    field.enableMultiselect()
    field.select(['One', 'Three'])

    expect(readChoiceField(field)).toEqual({
      options: ['One', 'Two', 'Three', 'Four'],
      selected: ['One', 'Three'],
      multiple: true,
      list: false,
    })

    applyChoiceSelection(field, ['Two', 'Three', 'Four'])
    expect(field.getSelected()).toEqual(['Two', 'Three', 'Four'])
  })

  it('supports multiselect option-list fields and clearing all values', async () => {
    const document = await PDFDocument.create()
    const field = document.getForm().createOptionList('regions')
    field.setOptions(['North', 'South', 'West'])
    field.enableMultiselect()
    applyChoiceSelection(field, ['North', 'West'])

    expect(readChoiceField(field).selected).toEqual(['North', 'West'])
    expect(readChoiceField(field).list).toBe(true)
    applyChoiceSelection(field, [])
    expect(field.getSelected()).toEqual([])
  })
})
