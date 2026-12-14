import { spawn } from "node:child_process";
import { once } from "node:events";
import { Worker } from "node:worker_threads";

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
  await Promise.all(items.map(item => limited(() => work(item))));
}
