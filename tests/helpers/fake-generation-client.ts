import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

// A fake Supabase client for the generation unit tests (start, runner,
// gateway). Every table call and rpc() is recorded in one ordered `log` and
// resolved through `respond`, so tests can check the order of the steps and
// the values written.

export type GenCall = {
  table: string;
  op: "select" | "insert" | "update" | "delete" | "rpc";
  values?: unknown;
  /** [method, column, value] for eq / in / lt / gt / gte / is. */
  filters: [string, string, unknown][];
  head?: boolean;
  /** The columns passed to select(), if any. */
  columns?: string;
};

export type GenResponse = { data?: unknown; error?: unknown; count?: number | null };

export type GenFakeOptions = {
  user?: string | null;
  respond?: (call: GenCall) => GenResponse;
};

export function fakeGenerationClient(options: GenFakeOptions = {}) {
  const log: GenCall[] = [];
  const user = options.user === undefined ? "user-1" : options.user;
  const respond: (call: GenCall) => GenResponse =
    options.respond ?? (() => ({ data: [], error: null }));

  const answer = (call: GenCall) => {
    const r = respond(call);
    return { data: r.data ?? null, error: r.error ?? null, count: r.count ?? null };
  };

  function builder(table: string) {
    const call: GenCall = { table, op: "select", filters: [] };
    let logged = false;
    const b: Record<string, unknown> = {};
    const record = () => {
      if (!logged) log.push(call);
      logged = true;
    };
    b.select = (columns?: string, opts?: { head?: boolean }) => {
      if (columns !== undefined && call.columns === undefined) call.columns = columns;
      if (opts?.head) call.head = true;
      return b;
    };
    b.order = () => b;
    b.limit = () => b;
    for (const method of ["eq", "in", "lt", "gt", "gte", "is"]) {
      b[method] = (column: string, value: unknown) => {
        call.filters.push([method, column, value]);
        return b;
      };
    }
    for (const op of ["insert", "update", "delete"] as const) {
      b[op] = (values?: unknown) => {
        call.op = op;
        if (values !== undefined) call.values = values;
        return b;
      };
    }
    const resolve = async () => {
      record();
      return answer(call);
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
          : { data: { user: null }, error: { name: "AuthSessionMissingError" } },
    },
    from: builder,
    rpc: async (fn: string, args: unknown) => {
      const call: GenCall = { table: fn, op: "rpc", values: args, filters: [] };
      log.push(call);
      return answer(call);
    },
  };

  return { client: client as unknown as SupabaseClient<Database>, log };
}

/** The log as short strings, e.g. "update generation_jobs". */
export function genSteps(log: GenCall[]): string[] {
  return log.map((c) => `${c.op} ${c.table}`);
}
