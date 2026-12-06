import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { publishedPackages } from "./published-packages.mjs";

const readRepositoryFile = (file) => readFile(new URL(`../${file}`, import.meta.url), "utf8");
const [readme, releaseConfig] = await Promise.all([
  readRepositoryFile("README.md"),
  readRepositoryFile("release-please-config.json").then(JSON.parse),
]);

const assertEveryPackageIn = (file, isListed) => {
  const messages = publishedPackages
    .filter((publishedPackage) => !isListed(publishedPackage))
    .map(({ name }) => `${name} is published but missing from ${file}; add it there.`);

  assert.equal(messages.length, 0, messages.join("\n"));
};

void test("the README plugin list links every published package", () => {
  assertEveryPackageIn(
    "the README plugin list",
    ({ directory, name }) =>
      readme.includes(`[\`${name}\`](https://www.npmjs.com/package/${name})`) &&
      readme.includes(`[Documentation](${directory}/)`),
  );
});

void test("release-please versions every published package", () => {
  assertEveryPackageIn("release-please-config.json", ({ directory }) =>
    Object.hasOwn(releaseConfig.packages, directory),
  );
});
