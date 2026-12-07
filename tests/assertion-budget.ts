import { afterEach, expect } from "vitest";

const limit = 1000;

/**
 * Vitest setup file every package's tests load. It fails a test that calls `expect` more than
 * 1000 times: Vitest's per-call cost dominates such a test, and under CI load it runs past the
 * 5000 ms timeout.
 */
afterEach(({ task }) => {
  const calls = expect.getState().assertionCalls;
  if (calls > limit) {
    throw new Error(
      `${task.name} made ${calls} expect calls (limit ${limit}). Collect violations in plain loops and assert once, as in packages/payload-roles/tests/unit/admin/matrix.test.ts.`,
    );
  }
});
