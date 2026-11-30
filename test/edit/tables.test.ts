/**
 * Runs every Level A table (test/edit/*.table.ts, see table.ts). A row with
 * `fail` set is a known open bug and runs as an expected failure.
 */
/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { canonical, runRow, type Table } from './table';

const modules = import.meta.glob<{ table: Table<unknown> }>('./*.table.ts', { eager: true });

describe.each(Object.entries(modules).map(([file, m]) => [m.table.name, file, m.table] as const))('%s (%s)', (_name, _file, table) => {
	for (const row of table.rows) {
		const title = row.fail ? `${row.name} [expected to fail: ${row.fail}]` : row.name;
		(row.fail ? it.fails : it)(title, () => {
			expect(runRow(table, row)).toBe(canonical(row.expect));
		});
	}
});
