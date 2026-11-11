import type { DocumentsClient } from "@/features/documents/register";

// A fake Supabase client for the delete and cleanup unit tests. It records
// every database call and Storage call in one ordered `log`, so tests can
// check the order (read paths → delete row → remove objects). Each table
// call resolves through `respond`; Storage list() answers from `folders`.

export type DbCall = {
  table: string;
  op: string;
  values?: unknown;
  // .eq / .lt / .in calls as [method, column, value].
  filters: [string, string, unknown][];
};

export type StorageEntry = {
  name: string;
  id: string | null;
  created_at: string | null;
  updated_at: string | null;
};

export type LogEntry =
  | { kind: "db"; call: DbCall }
  | { kind: "list"; prefix: string }
  | { kind: "remove"; paths: string[] };

export type FakeOptions = {
  user?: string | null;
  respond?: (call: DbCall) => { data: unknown; error: unknown };
  folders?: Record<string, StorageEntry[]>;
  listError?: boolean;
  removeError?: boolean;
  removeThrows?: boolean;
};

export function file(name: string, time: string): StorageEntry {
  return { name, id: `obj-${name}`, created_at: time, updated_at: time };
}

export function folder(name: string): StorageEntry {
  return { name, id: null, created_at: null, updated_at: null };
}

export function fakeDocumentsClient(options: FakeOptions = {}) {
  const log: LogEntry[] = [];
  const user = options.user === undefined ? "user-1" : options.user;
  const respond =
    options.respond ?? (() => ({ data: [], error: null }) as const);

  function builder(table: string) {
    const call: DbCall = { table, op: "select", filters: [] };
    let logged = false;
    const b: Record<string, unknown> = {};
    const record = () => {
      if (!logged) log.push({ kind: "db", call });
      logged = true;
    };
    b.select = () => b;
    b.order = () => b;
    for (const method of ["eq", "lt", "in"]) {
      b[method] = (column: string, value: unknown) => {
        call.filters.push([method, column, value]);
        return b;
      };
    }
    for (const op of ["insert", "update", "delete"]) {
      b[op] = (values?: unknown) => {
        call.op = op;
        if (values !== undefined) call.values = values;
        return b;
      };
    }
    const resolve = async () => {
      record();
      return respond(call);
    };
    b.single = resolve;
    b.maybeSingle = resolve;
    b.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
      resolve().then(ok, fail);
    return b;
  }

  const client = {
    auth: {
      getUser: async () =>
        user
          ? { data: { user: { id: user } }, error: null }
          : {
              data: { user: null },
              error: { name: "AuthSessionMissingError" },
            },
    },
    from: builder,
    storage: {
      from: () => ({
        list: async (prefix: string, opts?: { offset?: number }) => {
          log.push({ kind: "list", prefix });
          if (options.listError) {
            return { data: null, error: { message: "list failed" } };
          }
          const all = options.folders?.[prefix] ?? [];
          const offset = opts?.offset ?? 0;
          return { data: all.slice(offset, offset + 100), error: null };
        },
        remove: async (paths: string[]) => {
          log.push({ kind: "remove", paths });
          if (options.removeThrows) throw new TypeError("fetch failed");
          return options.removeError
            ? { data: null, error: { message: "remove failed" } }
            : { data: [], error: null };
        },
      }),
    },
  };

  return { client: client as unknown as DocumentsClient, log };
}

/** The log as short strings, e.g. "select documents", "remove a/b/c". */
export function steps(log: LogEntry[]): string[] {
  return log.map((entry) => {
    if (entry.kind === "db") return `${entry.call.op} ${entry.call.table}`;
    if (entry.kind === "list") return `list ${entry.prefix}`;
    return `remove ${entry.paths.join(",")}`;
  });
}
