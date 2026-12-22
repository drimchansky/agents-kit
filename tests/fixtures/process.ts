import { spawn } from "node:child_process";
import { once } from "node:events";
import type { TestContext } from "node:test";
import { Worker } from "node:worker_threads";

export type ExecOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
  timeout?: number;
  killSignal?: NodeJS.Signals | number;
  encoding?: BufferEncoding;
  signal?: AbortSignal;
};

export type ExecResult<T extends Buffer | string = Buffer> = {
  status: number | null;
  signal: NodeJS.Signals | null;
  stdout: T;
  stderr: T;
  error?: Error;
};

export function exec(command: string, args: readonly string[], options: ExecOptions & { encoding: BufferEncoding }): Promise<ExecResult<string>>;
export function exec(command: string, args: readonly string[], options?: ExecOptions): Promise<ExecResult<Buffer>>;
export function exec(command: string, args: readonly string[], options: ExecOptions = {}): Promise<ExecResult<Buffer | string>> {
  return new Promise(resolve => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      signal: options.signal,
      killSignal: "SIGKILL"
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let error: Error | undefined;
    const timer = options.timeout === undefined ? undefined : setTimeout(() => {
      error = Object.assign(new Error(`${command} timed out after ${options.timeout} ms`), { code: "ETIMEDOUT" });
      child.kill(options.killSignal ?? "SIGTERM");
    }, options.timeout);
    child.stdout!.on("data", chunk => out.push(chunk));
    child.stderr!.on("data", chunk => err.push(chunk));
    child.once("error", cause => { error ??= cause; });
    child.once("exit", () => clearTimeout(timer));
    child.once("close", (status, signal) => {
      clearTimeout(timer);
      const decode = (chunks: Buffer[]) => options.encoding ? Buffer.concat(chunks).toString(options.encoding) : Buffer.concat(chunks);
      resolve({ status, signal, stdout: decode(out), stderr: decode(err), error });
    });
    if (options.input !== undefined) {
      child.stdin!.on("error", () => {});
      child.stdin!.end(options.input);
    }
  });
}

export function spawnLiveChild(t: TestContext) {
  const child = spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio: ["pipe", "ignore", "ignore"] });
  t.after(async () => {
    if (child.kill("SIGKILL")) await once(child, "exit");
  });
  return child;
}

export const testAlive = `(()=>{try{return process.kill(${process.pid},0)}catch{return false}})()`;

export function ownerGone(): boolean {
  const owner = Number(process.env.WATCHDOG_TEST_PID);
  if (!owner) return false;
  try {
    process.kill(owner, 0);
    return false;
  } catch {
    return true;
  }
}

export async function deadPid(): Promise<number> {
  const child = spawn("true", [], { stdio: "ignore" });
  const pid = child.pid!;
  await once(child, "exit");
  return pid;
}

export function runWorker<T>(code: string, workerData: Record<string, unknown>): Promise<T> {
  return new Promise((resolveWorker, rejectWorker) => {
    const worker = new Worker(code, { eval: true, workerData });
    let result: T | undefined;
    let settled = false;
    worker.on("message", (value: T) => {
      result = value;
      settled = true;
    });
    worker.once("error", rejectWorker);
    worker.once("exit", exitCode => {
      if (exitCode !== 0) rejectWorker(new Error(`worker exited with code ${exitCode}`));
      else if (!settled) rejectWorker(new Error("worker exited without message"));
      else resolveWorker(result as T);
    });
  });
}

export function createLimiter(limit: number): <T>(run: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(run: () => Promise<T>): Promise<T> => {
    while (active >= limit) await new Promise<void>(resolve => waiting.push(resolve));
    active += 1;
    try {
      return await run();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
}

export async function mapLimit<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  const limited = createLimiter(limit);
  const results = await Promise.allSettled(items.map(item => limited(() => work(item))));
  const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failure) throw failure.reason;
}
