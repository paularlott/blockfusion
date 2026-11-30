/**
 * The schema check the editing core runs in debug mode (plan 2.5: `validate`
 * in src/edit/schema.ts). Until that exists this reports nothing, so every
 * caller (the invariant checker, the browser matrix's oracle 2, the Level A
 * tables) already goes through it.
 *
 * When src/edit/schema.ts lands (phase P1A), replace the body with:
 *
 *   export { validate } from '../../src/edit/schema';
 *
 * and the matrix and regression specs start checking it everywhere.
 */
export interface SchemaViolation {
	rule: string;
	message: string;
}

export function validate(_root: Element): SchemaViolation[] {
	return [];
}
