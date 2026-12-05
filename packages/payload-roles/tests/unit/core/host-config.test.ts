import { readFileSync } from "node:fs";

import { sqliteAdapter } from "@payloadcms/db-sqlite";
import type { Config } from "payload";
import { expect, test } from "vitest";

import { rolesPlugin } from "@codlume/payload-roles";

import { findHostConfigProblems } from "../../../../../tests/host-config.ts";

test("keeps the host app's config and leaves it alone when disabled", async () => {
  const problems = await findHostConfigProblems({
    host: (): Config => ({
      admin: { user: "users" },
      collections: [
        { auth: true, fields: [], slug: "users" },
        { fields: [], slug: "pages", trash: true, versions: { drafts: true } },
        { access: { read: () => true }, fields: [], slug: "posts" },
      ],
      globals: [{ fields: [], slug: "settings", versions: { drafts: true } }],
      db: sqliteAdapter({ client: { url: ":memory:" } }),
      secret: "host-config",
    }),
    apply: (config, enabled) =>
      rolesPlugin({ collections: ["users", "pages", "posts"], enabled, globals: ["settings"] })(
        config,
      ),
    replaces: {
      "collections.*.access.*": "each access function becomes `roles AND app`",
      "globals.*.access.*": "each access function becomes `roles AND app`",
      onInit: "the plugin's startup checks run around the app's onInit",
      "custom.@codlume/payload-roles": "the plugin's own state",
    },
    keptWhenDisabled: {
      "collections.roles": "keeps the roles collection",
      "collections.users.fields": "the user fields",
      "collections.users.hooks.beforeChange": "The bootstrap still runs",
      "custom.@codlume/payload-roles": "the plugin's state in `config.custom`",
      onInit: "logs `enforcement_disabled` at startup",
    },
    readme: readFileSync(new URL("../../../README.md", import.meta.url), "utf8"),
  });

  expect(problems).toEqual([]);
});
