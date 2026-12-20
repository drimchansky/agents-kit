import type { Db, QueryResult } from "../db/handle.ts";

export interface Call {
  readonly text: string;
  readonly params: readonly unknown[];
}

type Answer = readonly Record<string, unknown>[] | number | undefined;
type Responder = (params: readonly unknown[], text: string) => Answer;

interface Rule {
  readonly pattern: RegExp;
  readonly respond: Responder;
}

export class FakeDb implements Db {
  readonly calls: Call[] = [];
  #rules: Rule[] = [];

  on(pattern: RegExp, respond: Responder = () => []): this {
    this.#rules.push({ pattern, respond });
    return this;
  }

  async query<Row = Record<string, unknown>>(text: string, params: readonly unknown[] = []): Promise<QueryResult<Row>> {
    this.calls.push({ text, params });
    const rule = this.#rules.find(candidate => candidate.pattern.test(text));
    if (!rule) throw new Error(`FakeDb has no answer for: ${text}`);
    const answer = rule.respond(params, text);
    if (typeof answer === "number") return { rows: [], rowCount: answer };
    const rows = [...(answer ?? [])] as Row[];
    return { rows, rowCount: rows.length };
  }

  async transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
    this.calls.push({ text: "BEGIN", params: [] });
    try {
      const result = await work(this);
      this.calls.push({ text: "COMMIT", params: [] });
      return result;
    } catch (error) {
      this.calls.push({ text: "ROLLBACK", params: [] });
      throw error;
    }
  }

  matching(pattern: RegExp): Call[] {
    return this.calls.filter(call => pattern.test(call.text));
  }
}
