import { readFileSync } from "node:fs";

import { sqliteAdapter } from "@payloadcms/db-sqlite";
import type { Config } from "payload";
import { expect, test } from "vitest";

import { activityPlugin } from "@codlume/payload-activity";

import { findHostConfigProblems } from "../../../../tests/host-config.ts";

test("keeps the host app's config and leaves it alone when disabled", async () => {
  const problems = await findHostConfigProblems({
    host: (): Config => ({
      admin: { user: "users" },
      collections: [
        { auth: true, fields: [], slug: "users" },
        { fields: [{ name: "title", type: "text" }], slug: "posts" },
      ],
      globals: [{ fields: [{ name: "siteName", type: "text" }], slug: "settings" }],
      db: sqliteAdapter({ client: { url: ":memory:" } }),
      secret: "host-config",
    }),
    apply: (config, enabled) =>
      activityPlugin({ collections: ["posts"], enabled, globals: ["settings"] })(config),
    keptWhenDisabled: {
      "collections.posts.fields": "`enabled: false` keeps the field in the schema",
      "globals.settings.fields": "`enabled: false` keeps the field in the schema",
    },
    readme: readFileSync(new URL("../../README.md", import.meta.url), "utf8"),
  });

  expect(problems).toEqual([]);
});
