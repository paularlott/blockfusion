/**
 * The test-side editing helpers, bundled into the test page as
 * `window.bfTest` (see injectTestHelpers in e2e/editing.ts): the selection
 * marker parser and printer and the invariant checker from test/edit, the
 * same code the vitest tables use.
 */
import * as invariants from '../../test/edit/invariants';
import * as markers from '../../test/edit/markers';

(window as unknown as { bfTest: unknown }).bfTest = { ...markers, ...invariants };
