import { DatabaseSync } from 'node:sqlite';

// D1 uses SQLite's positional and numbered parameters. Rebind them in SQL
// occurrence order for node:sqlite, leaving quoted SQL and comments untouched.
export function positionalSql(sql, values) {
  let out = '', args = [], index = 0, state = '';
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i], next = sql[i + 1];
    if (state === 'line') { out += c; if (c === '\n') state = ''; continue; }
    if (state === 'block') { out += c; if (c === '*' && next === '/') { out += next; i++; state = ''; } continue; }
    if (state) {
      out += c;
      if (c === state) {
        if (next === state && state !== ']') { out += next; i++; }
        else state = '';
      }
      continue;
    }
    if (c === '-' && next === '-') { out += '--'; i++; state = 'line'; continue; }
    if (c === '/' && next === '*') { out += '/*'; i++; state = 'block'; continue; }
    if ("'\"\x60[".includes(c)) { state = c === '[' ? ']' : c; out += c; continue; }
    if (c === '?') {
      const digits = sql.slice(i + 1).match(/^\d+/)?.[0];
      const n = digits ? Number(digits) : index + 1;
      if (!Number.isSafeInteger(n) || n < 1 || n > values.length) throw new Error('Invalid SQL binding');
      index = Math.max(index, n);
      args.push(values[n - 1]); out += '?'; if (digits) i += digits.length;
      continue;
    }
    out += c;
  }
  return { sql: out, args };
}

export function openSqliteBinding(filename) {
  const sqlite = new DatabaseSync(filename);
  sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=15000;');
  class Prepared {
    constructor(sql, values = []) { this.sql = sql; this.values = values; }
    bind(...values) { return new Prepared(this.sql, values); }
    execute() {
      const {sql, args} = positionalSql(this.sql, this.values);
      const normalized = args.map(value => typeof value === 'boolean' ? Number(value) :
        value instanceof ArrayBuffer ? new Uint8Array(value) : value);
      const stmt = sqlite.prepare(sql);
      if (stmt.columns().length) {
        const results = stmt.all(...normalized).map(row => ({...row}));
        return {success:true, results, meta:{changes:0}};
      }
      const result = stmt.run(...normalized);
      return {success:true, results:[], meta:{changes:Number(result.changes), last_row_id:Number(result.lastInsertRowid)}};
    }
    async first(column) { const row = this.execute().results[0] ?? null; return column === undefined || row === null ? row : row[column] ?? null; }
    async all() { return this.execute(); }
    async run() { return this.execute(); }
  }
  return {
    prepare(sql) { return new Prepared(sql); },
    async batch(statements) {
      if (!Array.isArray(statements) || statements.some(s => !(s instanceof Prepared))) throw new Error('Invalid batch');
      sqlite.exec('BEGIN IMMEDIATE');
      try { const results = statements.map(s => s.execute()); sqlite.exec('COMMIT'); return results; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
    close() { sqlite.close(); }
  };
}
