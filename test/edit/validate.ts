/**
 * The schema check the editing core runs in debug mode (plan 2.5: `validate`
 * in src/edit/schema.ts), as the invariant checker, the browser matrix's
 * oracle 2 and the Level A tables use it. Callers pass `touched` (the blocks
 * an edit changed) so untouched author content is not checked (owner
 * decision 1).
 */
export { validate } from '../../src/edit/schema';
export type { Violation as SchemaViolation, ValidateOptions } from '../../src/edit/schema';
