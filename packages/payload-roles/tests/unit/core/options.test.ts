import { sqliteAdapter } from "@payloadcms/db-sqlite";
import { type CollectionConfig, type Config, type Field, sanitizeConfig } from "payload";
import { expect, test } from "vitest";

import { resolveOptions } from "../../../src/options.ts";

const config = (): Parameters<typeof resolveOptions>[0] => ({
  collections: [
    { auth: true, fields: [{ name: "team", type: "text" }], slug: "users" },
    { fields: [], slug: "pages", versions: { drafts: { localizeStatus: true } } },
    { fields: [], slug: "posts" },
    { auth: true, fields: [], slug: "customers" },
  ],
  globals: [{ fields: [], slug: "settings" }],
});

test("defaults follow Payload's admin user collection and the documented names", () => {
  const { options, problems } = resolveOptions(config(), { collections: ["posts"] });
  expect(problems).toEqual([]);
  expect(options).toEqual({
    claimField: "rolesBootstrapClaim",
    collections: ["posts"],
    debug: false,
    enabled: true,
    globals: [],
    permissionsField: "permissions",
    rolesField: "roles",
    rolesSlug: "roles",
    superAdminField: "superAdmin",
    userCollection: "users",
  });
  expect(
    resolveOptions({ ...config(), admin: { user: "customers" } }, { collections: ["posts"] })
      .options.userCollection,
  ).toBe("customers");
});

test("every configuration problem is reported in one pass", () => {
  const { problems } = resolveOptions(config(), {
    collections: ["pages", "posts", "posts", "missing", "payload-jobs"],
    globals: ["nope"],
    rolesField: "team",
    rolesSlug: "posts",
    superAdminField: "email",
    userCollection: "pages",
  });
  expect(problems.toSorted()).toEqual(
    [
      'Collection "missing" does not exist.',
      'Collection "pages" uses `versions.drafts.localizeStatus`, which the roles plugin does not support.',
      'Collection "payload-jobs" is a Payload system collection and cannot be managed.',
      'Global "nope" does not exist.',
      'User collection "pages" must be auth-enabled.',
      '`collections` must not contain duplicate slug "posts".',
      '`rolesSlug` "posts" is already a collection; choose another slug.',
    ].toSorted(),
  );

  const { problems: fieldProblems } = resolveOptions(config(), {
    collections: ["posts"],
    rolesField: "team",
    superAdminField: "email",
  });
  expect(fieldProblems.toSorted()).toEqual([
    'Collection "users" already has a top-level field named "team".',
    'Field "email" on "users" is reserved by Payload.',
  ]);
});

// Turns on every option that makes Payload add top-level fields to an auth collection.
const maximalConfig = () =>
  ({
    collections: [
      {
        auth: {
          forgotPassword: { minRequestInterval: 60_000 },
          loginWithUsername: true,
          maxLoginAttempts: 5,
          useAPIKey: true,
          useSessions: true,
          verify: true,
        },
        fields: [],
        folders: true,
        slug: "users",
        trash: true,
      },
      { fields: [], slug: "posts" },
    ],
    db: sqliteAdapter({ client: { url: ":memory:" } }),
    secret: "roles-unit-test-secret",
  }) satisfies Config;

test("every field name Payload adds to the user collection is reserved", async () => {
  const { collections } = await sanitizeConfig(maximalConfig());
  const payloadFieldNames = collections
    .filter(({ slug }) => slug === "users")
    .flatMap(({ fields }) => fields.flatMap((field) => ("name" in field ? [field.name] : [])));

  const acceptedNames = payloadFieldNames.filter(
    (name) =>
      !resolveOptions(maximalConfig(), { collections: ["posts"], rolesField: name }).problems.some(
        (problem) => problem.includes(`"${name}"`),
      ),
  );

  expect(
    acceptedNames,
    "payload-roles accepts these Payload-owned field names; add them to RESERVED_USER_FIELDS in src/options.ts",
  ).toEqual([]);
});

test.each([
  ["a row", { fields: [{ name: "team", type: "text" }], type: "row" }],
  [
    "a collapsible",
    { fields: [{ name: "team", type: "text" }], label: "Team", type: "collapsible" },
  ],
  ["an unnamed group", { fields: [{ name: "team", type: "text" }], label: "Team", type: "group" }],
  [
    "an unnamed tab",
    { tabs: [{ fields: [{ name: "team", type: "text" }], label: "Team" }], type: "tabs" },
  ],
] satisfies [string, Field][])("a user field hidden in %s is detected", (_label, field) => {
  const { problems } = resolveOptions(
    {
      collections: [
        { auth: true, fields: [field], slug: "users" },
        { fields: [], slug: "posts" },
      ],
    },
    { collections: ["posts"], rolesField: "team" },
  );
  expect(problems).toEqual(['Collection "users" already has a top-level field named "team".']);
});

test("no managed target and an unsafe field name are rejected", () => {
  const { problems } = resolveOptions(config(), { rolesField: "1-bad" });
  expect(problems).toEqual([
    '`rolesField` "1-bad" must start with a letter and contain only letters, numbers, or underscores.',
    "Configure at least one managed target with `collections` or `globals`.",
  ]);
});

test("a user collection with drafts is rejected, while plain versions are allowed", () => {
  const withUsers = (versions: NonNullable<CollectionConfig["versions"]>) => ({
    ...config(),
    collections: [
      { auth: true, fields: [], slug: "users", versions },
      { fields: [], slug: "posts" },
    ],
  });
  const problem =
    'User collection "users" uses `versions.drafts`, which the roles plugin does not support.';

  expect(resolveOptions(withUsers({ drafts: true }), { collections: ["posts"] }).problems).toEqual([
    problem,
  ]);
  expect(
    resolveOptions(withUsers({ drafts: { autosave: true } }), { collections: ["posts"] }).problems,
  ).toEqual([problem]);
  expect(resolveOptions(withUsers(true), { collections: ["posts"] }).problems).toEqual([]);
  expect(
    resolveOptions(withUsers({ drafts: false, maxPerDoc: 5 }), { collections: ["posts"] }).problems,
  ).toEqual([]);
});
