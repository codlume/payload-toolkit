import { existsSync, readFileSync, readdirSync } from "node:fs";

const packagesDirectory = new URL("../packages/", import.meta.url);

// Every non-private package under packages/, as `{ directory, name }` with the
// directory relative to the repository root. Lists of plugins derive from this.
export const publishedPackages = readdirSync(packagesDirectory)
  .toSorted()
  .flatMap((directoryName) => {
    const manifestURL = new URL(`${directoryName}/package.json`, packagesDirectory);

    if (!existsSync(manifestURL)) {
      return [];
    }

    const manifest = JSON.parse(readFileSync(manifestURL, "utf8"));

    return manifest.private
      ? []
      : [{ directory: `packages/${directoryName}`, name: manifest.name }];
  });
