import { readFileSync } from "node:fs";

import { sqliteAdapter } from "@payloadcms/db-sqlite";
import type { Config } from "payload";
import sharp from "sharp";
import { expect, test } from "vitest";

import { blurHashPlugin } from "@codlume/payload-blurhash";

import { findHostConfigProblems } from "../../../../tests/host-config.ts";

test("keeps the host app's config and leaves it alone when disabled", async () => {
  const problems = await findHostConfigProblems({
    host: (): Config => ({
      collections: [
        { fields: [{ name: "alt", type: "text" }], slug: "media", upload: true },
        { fields: [], slug: "posts" },
      ],
      db: sqliteAdapter({ client: { url: ":memory:" } }),
      secret: "host-config",
      sharp,
    }),
    apply: (config, enabled) => blurHashPlugin({ collections: ["media"], enabled })(config),
    keptWhenDisabled: {
      "collections.media.fields": "`enabled: false` keeps the stored field",
      // The kept field's hook reads the operation to restore a version's stored value.
      "collections.media.hooks.beforeOperation":
        "Restoring an upload version restores that version's stored BlurHash",
    },
    readme: readFileSync(new URL("../../README.md", import.meta.url), "utf8"),
  });

  expect(problems).toEqual([]);
});
