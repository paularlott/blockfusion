/**
 * Switches for the phased move to the new editing core (CORE-PLAN section 3).
 * Each phase turns its capability on here, so one line reverts it; with a flag
 * off the legacy path runs unchanged. Removed in P8 with the legacy code.
 */
export interface EditFlags {
	/** P3: inline marks, stored marks, links and toolbar state on runs.ts/marks.ts. */
	marks: boolean;
	/** P4: block types, lists, quotes, indent and alignment on blocks.ts. */
	blocks: boolean;
	/** P5: structural input (Enter, deletes across nodes, cut, paste, drop, inserts) through the InputRouter. */
	input: boolean;
	/** P6: typing, composition and the provisional-space rule. */
	typing: boolean;
}

/** The current switches. Mutable so tests can turn a capability on or off. */
export const flags: EditFlags = {
	marks: false,
	blocks: false,
	input: false,
	typing: false,
};
