import { readFileSync } from "node:fs";

import { sqliteAdapter } from "@payloadcms/db-sqlite";
import type { Config } from "payload";
import { expect, test } from "vitest";

import { livePreviewPlugin } from "../../src/index.ts";

import { findHostConfigProblems } from "../../../../tests/host-config.ts";

const url = "http://localhost:3000/preview";

test("keeps the host app's config and leaves it alone when disabled", async () => {
  const problems = await findHostConfigProblems({
    host: (): Config => ({
      admin: { livePreview: { collections: ["posts"], globals: ["footer"], url } },
      collections: [
        { admin: { livePreview: { url } }, fields: [], slug: "pages" },
        { fields: [], slug: "posts" },
      ],
      globals: [
        { admin: { livePreview: { url } }, fields: [], slug: "header" },
        { fields: [], slug: "footer" },
      ],
      db: sqliteAdapter({ client: { url: ":memory:" } }),
      secret: "host-config",
    }),
    apply: (config, enabled) => livePreviewPlugin({ enabled })(config),
    readme: readFileSync(new URL("../../README.md", import.meta.url), "utf8"),
  });

  expect(problems).toEqual([]);
});
