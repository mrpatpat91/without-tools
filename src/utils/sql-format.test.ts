import { describe, expect, it } from 'vitest'
import { formatSql, minifySql } from './sql-format'

describe('sql-format', () => {
  it('formats a SELECT query with clauses and uppercase keywords', () => {
    const sql = 'select id, name, email from users left join orders on users.id = orders.user_id where active = 1 and role = \'admin\' order by id desc limit 10;'
    const res = formatSql(sql, { keywordCase: 'upper', indent: 2 })
    expect(res.formatted).toContain('SELECT id,')
    expect(res.formatted).toContain('\nFROM users\nLEFT JOIN orders')
    expect(res.formatted).toContain('\n  ON users.id = orders.user_id\nWHERE active = 1\n  AND role = \'admin\'')
    expect(res.formatted).toContain('\nORDER BY id DESC\nLIMIT 10;')
    expect(res.statements).toBe(1)
  })

  it('preserves strings, quoted identifiers, and comments', () => {
    const sql = `SELECT 'select from where' AS txt, \`from\` -- keep comment\nFROM tbl /* block */ WHERE x = 1`
    const res = formatSql(sql, { dialect: 'mysql', keywordCase: 'lower' })
    expect(res.formatted).toContain(`'select from where'`)
    expect(res.formatted).toContain('`from`')
    expect(res.formatted).toContain('-- keep comment')
    expect(res.formatted).toContain('/* block */')
    expect(res.formatted).toContain('select ')
    expect(res.formatted).toContain('from tbl')
  })

  it('minifies SQL and strips comments safely', () => {
    const sql = `SELECT id, name -- inline\nFROM users /* block */\nWHERE active = 1;`
    const res = minifySql(sql, { keywordCase: 'upper' })
    expect(res.formatted).toBe('SELECT id, name FROM users WHERE active = 1;')
    expect(res.statements).toBe(1)
  })

  it('handles multiple statements and empty input', () => {
    expect(formatSql('   ').formatted).toBe('')
    const multi = formatSql('select 1; select 2;')
    expect(multi.statements).toBe(2)
    expect(multi.formatted).toBe('SELECT 1;\n\nSELECT 2;')
  })
})
