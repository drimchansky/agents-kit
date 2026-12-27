import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { askClaude, JUDGE_MODEL, withRetries } from "./review-bench.ts";

const MODEL_LIBRARY = "@earendil-works/pi-coding-agent";
const UNSTRIPPABLE = "constructor(readonly dir: string, readonly excludedProducers: readonly string[] = []) {";
const STRIPPABLE = "readonly dir: string; readonly excludedProducers: readonly string[]; constructor(dir: string, excludedProducers: readonly string[] = []) { this.dir = dir; this.excludedProducers = excludedProducers;";
const TOOL_NAMES: Record<string, string> = { read: "Read", grep: "Grep", find: "Glob", ls: "Glob" };

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === MODEL_LIBRARY) return { url: import.meta.url, shortCircuit: true };
    if (specifier.startsWith(".") && specifier.endsWith(".js") && context.parentURL !== undefined) {
      const source = new URL(`${specifier.slice(0, -3)}.ts`, context.parentURL);
      if (existsSync(source)) return next(source.href, context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    const loaded = next(url, context);
    if (!url.endsWith("/scripts/eval/eval.ts")) return loaded;
    const source = Buffer.from(loaded.source as Uint8Array).toString();
    if (!source.includes(UNSTRIPPABLE)) throw new Error("ReviewBench's eval.ts has changed, so review-bench-judge.ts cannot prepare it for Node");
    return { ...loaded, source: source.replace(UNSTRIPPABLE, STRIPPABLE) };
  },
});

const model = { provider: "claude-cli", id: JUDGE_MODEL, name: JUDGE_MODEL, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };

export const AuthStorage = { create: () => ({ setRuntimeApiKey() {} }) };
export const ModelRegistry = { create: () => ({ getAvailable: () => [model], getAll: () => [model] }) };
export const SettingsManager = { inMemory: () => ({}) };
export const SessionManager = { inMemory: () => ({}), create: () => ({}) };
export const getAgentDir = () => "";

export class DefaultResourceLoader {
  options: { systemPrompt: string };
  constructor(options: { systemPrompt: string }) { this.options = options; }
  async reload() {}
}

interface SessionOptions {
  readonly cwd: string;
  readonly thinkingLevel: string;
  readonly resourceLoader: DefaultResourceLoader;
  readonly noTools?: "all";
  readonly tools?: readonly string[];
}

const log = (record: object) => appendFileSync(process.env.REVIEW_BENCH_CALLS!, `${JSON.stringify(record)}\n`);

export async function createAgentSession({ cwd, thinkingLevel, resourceLoader, noTools, tools = [] }: SessionOptions) {
  const messages: { role: string; content: { type: "text"; text: string }[] }[] = [];
  const listeners: ((event: object) => void)[] = [];
  const cancelled = new AbortController();
  const toolList = noTools === "all" ? "" : [...new Set(tools.map(name => TOOL_NAMES[name]))].join(",");
  const fixed = ["--effort", thinkingLevel, "--system-prompt", resourceLoader.options.systemPrompt, "--tools", toolList, ...(toolList === "" ? [] : ["--allowedTools", toolList])];
  let session: string | null = null;

  const ask = (text: string) => withRetries(async () => {
    const id = session ?? randomUUID();
    log({ session: id, cwd });
    const answer = await askClaude([...fixed, session === null ? "--session-id" : "--resume", id], { env: process.env, cwd, input: text, signal: cancelled.signal });
    log({ session: id, usd: answer.usd });
    session = id;
    return answer;
  }, cancelled.signal, line => console.error(line));

  return {
    session: {
      messages,
      subscribe(listener: (event: object) => void) { listeners.push(listener); },
      async abort() { cancelled.abort(); },
      dispose() {},
      async prompt(text: string) {
        messages.push({ role: "user", content: [{ type: "text", text }] });
        const answer = await ask(text);
        messages.push({ role: "assistant", content: [{ type: "text", text: answer.text }] });
        for (const listener of listeners) listener({ type: "turn_end", message: { usage: { cost: { total: answer.usd } } } });
      },
    },
  };
}
