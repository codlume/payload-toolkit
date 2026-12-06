/**
 * The conformance check every plugin package runs on its config transform.
 *
 * It runs the plugin once to find every slot it writes, puts an app-owned sentinel in each of
 * those slots and beside them, and runs it again: each sentinel must survive next to the plugin's
 * own additions. With `enabled: false` the output must equal the input except for the slots
 * `keptWhenDisabled` lists, each quoting the README line that documents it.
 *
 * Paths read like `collections.posts.hooks.beforeChange`: a config list with `slug`s is keyed by
 * slug. Patterns match one segment per `*`.
 */
export type HostConfigSpec<Config extends object> = {
  /** A fresh host config that gives the plugin every target it acts on. */
  host: () => Config;
  apply: (config: Config, enabled: boolean) => Config | Promise<Config>;
  /** Slots where the plugin owns or composes the value instead of keeping the app's, with why. */
  replaces?: Record<string, string>;
  /** Slots `enabled: false` still changes, each with the README text that documents it. */
  keptWhenDisabled?: Record<string, string>;
  readme: string;
};

type Path = readonly string[];
type Slot = {
  path: Path;
  kind: "entry" | "list" | "removed" | "value";
  added: number;
  value: unknown;
};
type Expectation = {
  path: Path;
  sentinel: unknown;
  kind: Slot["kind"] | "sibling";
  minLength: number;
};

const SENTINEL_KEY = "appSentinel";
const SENTINEL_SLUG = "app-sentinel";
const appSentinel = () => undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

const slugOf = (value: unknown) =>
  isRecord(value) && typeof value.slug === "string" ? value.slug : undefined;

const isSlugList = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) && value.length > 0 && value.every((entry) => slugOf(entry) !== undefined);

/** A Payload component (`{ path, serverProps }`) fills its slot whole. */
const isComponent = (value: unknown) => isRecord(value) && typeof value.path === "string";

const format = (path: Path) => (path.length === 0 ? "(root)" : path.join("."));

const matches = (pattern: string, path: Path) => {
  const segments = pattern.split(".");
  return (
    segments.length === path.length &&
    segments.every((segment, index) => segment === "*" || segment === path[index])
  );
};

const matchesAny = (patterns: readonly string[], path: Path) =>
  patterns.some((pattern) => matches(pattern, path));

const child = (node: unknown, segment: string): unknown =>
  Array.isArray(node)
    ? node.find((entry) => slugOf(entry) === segment)
    : isRecord(node)
      ? node[segment]
      : undefined;

const at = (root: unknown, path: Path) =>
  path.reduce<unknown>((node, segment) => child(node, segment), root);

/** Every slot `after` changed from `before`. An empty list counts as no list. */
const changedSlots = (
  before: unknown,
  after: unknown,
  stopAt: readonly string[],
  path: Path = [],
): Slot[] => {
  if (before === after) {
    return [];
  }
  if (path.length > 0 && matchesAny(stopAt, path)) {
    return [{ path, kind: "value", added: 0, value: after }];
  }
  if (isSlugList(after) && (before === undefined || isSlugList(before))) {
    const removed = (before ?? [])
      .map((entry) => slugOf(entry) ?? "")
      .filter((slug) => child(after, slug) === undefined)
      .map((slug) => ({
        path: [...path, slug],
        kind: "removed" as const,
        added: 0,
        value: undefined,
      }));
    return after
      .flatMap((entry) => {
        const slug = slugOf(entry) ?? "";
        const previous = child(before, slug);
        return previous === undefined
          ? [{ path: [...path, slug], kind: "entry" as const, added: 0, value: entry }]
          : changedSlots(previous, entry, stopAt, [...path, slug]);
      })
      .concat(removed);
  }
  if (Array.isArray(after)) {
    const previous: unknown[] = Array.isArray(before) ? before : [];
    const same =
      previous.length === after.length && previous.every((entry, index) => entry === after[index]);
    return same
      ? []
      : [{ path, kind: "list", added: after.length - previous.length, value: after }];
  }
  if (isRecord(after) && !isComponent(after) && (before === undefined || isRecord(before))) {
    const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after)]);
    return [...keys].flatMap((key) =>
      changedSlots(before?.[key], after[key], stopAt, [...path, key]),
    );
  }
  return [{ path, kind: "value", added: 0, value: after }];
};

const parentOf = (root: unknown, path: Path) => {
  let node: unknown = root;
  for (const segment of path.slice(0, -1)) {
    let next = child(node, segment);
    if (next === undefined && isRecord(node)) {
      next = {};
      node[segment] = next;
    }
    node = next;
  }
  return node;
};

const place = (root: unknown, path: Path, value: unknown) => {
  const parent = parentOf(root, path);
  const key = path.at(-1);
  if (isRecord(parent) && key !== undefined) {
    parent[key] = value;
  }
};

/** Builds the host with a sentinel in and beside every slot, and what each sentinel must become. */
const withSentinels = (host: object, slots: readonly Slot[]) => {
  const expectations: Expectation[] = [];
  const containers = new Map<string, Path>();
  for (const slot of slots) {
    for (let length = 0; length < slot.path.length; length++) {
      const container = slot.path.slice(0, length);
      containers.set(format(container), container);
    }
  }
  for (const container of containers.values()) {
    const node = container.length === 0 ? host : at(host, container);
    if (Array.isArray(node)) {
      const sentinel = { fields: [], slug: SENTINEL_SLUG };
      node.push(sentinel);
      expectations.push({
        path: [...container, SENTINEL_SLUG],
        sentinel,
        kind: "sibling",
        minLength: 0,
      });
    } else {
      const sentinel = `app:${format([...container, SENTINEL_KEY])}`;
      place(host, [...container, SENTINEL_KEY], sentinel);
      expectations.push({
        path: [...container, SENTINEL_KEY],
        sentinel,
        kind: "sibling",
        minLength: 0,
      });
    }
  }
  for (const slot of slots) {
    if (slot.kind === "list") {
      const sentinel = { name: SENTINEL_KEY, type: "text" };
      const list = at(host, slot.path);
      if (Array.isArray(list)) {
        list.push(sentinel);
      } else {
        place(host, slot.path, [sentinel]);
      }
      const length = Array.isArray(list) ? list.length : 1;
      expectations.push({
        path: slot.path,
        sentinel,
        kind: slot.kind,
        minLength: length + slot.added,
      });
    } else if (slot.kind === "value") {
      const sentinel =
        typeof slot.value === "function" ? appSentinel.bind(undefined) : `app:${format(slot.path)}`;
      place(host, slot.path, sentinel);
      expectations.push({ path: slot.path, sentinel, kind: slot.kind, minLength: 0 });
    } else if (slot.kind === "removed") {
      expectations.push({
        path: slot.path,
        sentinel: at(host, slot.path),
        kind: slot.kind,
        minLength: 0,
      });
    }
  }
  return expectations;
};

const lost = (output: unknown, { path, sentinel, kind, minLength }: Expectation) => {
  const value = at(output, path);
  if (kind === "list") {
    if (!Array.isArray(value) || !value.includes(sentinel)) {
      return `${format(path)} lost the app's entry; append the plugin's entries to the app's list instead of replacing it.`;
    }
    return value.length < minLength
      ? `${format(path)} kept the app's entry but lost the plugin's own.`
      : undefined;
  }
  if (kind === "removed") {
    return value === sentinel ? undefined : `${format(path)} was removed; keep the app's entry.`;
  }
  return value === sentinel
    ? undefined
    : `${format(path)} lost the app's value; spread the app's config after the plugin's so the app wins this slot.`;
};

/** Freezes the app's config so a plugin that edits it in place throws instead of passing. */
const freeze = <Value>(value: Value): Value => {
  if ((Array.isArray(value) || isRecord(value)) && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
};

const normalize = (text: string) => text.replaceAll(/\s+/g, " ");

export const findHostConfigProblems = async <Config extends object>(
  spec: HostConfigSpec<Config>,
): Promise<string[]> => {
  const replaces = Object.keys(spec.replaces ?? {});
  const kept = Object.entries(spec.keptWhenDisabled ?? {});
  const problems: string[] = [];

  const bare = spec.host();
  const slots = changedSlots(bare, await spec.apply(freeze(bare), true), replaces);
  for (const pattern of replaces) {
    if (!slots.some((slot) => matches(pattern, slot.path))) {
      problems.push(`replaces "${pattern}" matches no slot the plugin writes; delete it.`);
    }
  }

  const sentinelHost = () => {
    const host = spec.host();
    return { host, expectations: withSentinels(host, slots) };
  };

  const enabled = sentinelHost();
  const output = await spec.apply(freeze(enabled.host), true);
  for (const expectation of enabled.expectations) {
    if (!(expectation.kind === "value" && matchesAny(replaces, expectation.path))) {
      const problem = lost(output, expectation);
      if (problem) {
        problems.push(problem);
      }
    }
  }

  const disabled = sentinelHost();
  const changes = changedSlots(
    disabled.host,
    await spec.apply(freeze(disabled.host), false),
    kept.map(([pattern]) => pattern),
  );
  for (const change of changes) {
    if (!kept.some(([pattern]) => matches(pattern, change.path))) {
      problems.push(
        `${format(change.path)} changed with enabled: false; leave the app's config as it was, or document why disabled mode keeps it and list it in keptWhenDisabled.`,
      );
    }
  }
  const readme = normalize(spec.readme);
  for (const [pattern, documented] of kept) {
    if (!changes.some((change) => matches(pattern, change.path))) {
      problems.push(
        `keptWhenDisabled "${pattern}" matches nothing enabled: false changes; delete it.`,
      );
    }
    if (!readme.includes(normalize(documented))) {
      problems.push(`keptWhenDisabled "${pattern}" cites text the README does not contain.`);
    }
  }
  return problems;
};
