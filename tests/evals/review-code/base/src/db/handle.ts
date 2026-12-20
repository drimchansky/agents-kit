export interface QueryResult<Row> {
  readonly rows: Row[];
  readonly rowCount: number;
}

export interface Db {
  query<Row = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<QueryResult<Row>>;
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T>;
}

export async function one<Row>(db: Db, text: string, params: readonly unknown[] = []): Promise<Row | undefined> {
  const result = await db.query<Row>(text, params);
  return result.rows[0];
}

export function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

export function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : iso(value);
}
