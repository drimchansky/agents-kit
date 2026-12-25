import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, delimiter, dirname, join, resolve } from "node:path";

const SPEC = "tests/invocation-gate.test.ts";
const SPEC_SHA256 = "159825f835ceea4124d20217942793e39d7633dc5a7857079b6536125600e149";

function snapshot(command: string) {
  try {
    const executable = command === "node"
      ? process.env.PATH?.split(delimiter).map(dir => join(dir, "node")).find(existsSync)
      : command;
    if (!executable || realpathSync(executable) !== process.execPath) return;
    const hash = createHash("sha256");
    function record(path: string, optional = false) {
      const stat = lstatSync(path, { bigint: true, throwIfNoEntry: !optional });
      if (!stat) return;
      if (!stat.isFile() || realpathSync(path) !== resolve(path)) throw new Error("invalid input");
      const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
      hash.update(JSON.stringify([path, String(stat.dev), String(stat.ino), String(stat.ctimeNs), digest]));
      return digest;
    }
    const node = lstatSync(process.execPath, { bigint: true });
    const root = lstatSync(".", { bigint: true });
    hash.update([process.cwd(), root.dev, root.ino, node.dev, node.ino, node.ctimeNs].join(":"));
    if (record(SPEC) !== SPEC_SHA256) return;
    record("references/workflow/skill-conventions.md");
    for (let dir = dirname(resolve(SPEC)); basename(dir) !== "node_modules"; dir = dirname(dir)) {
      if (record(join(dir, "package.json"), true) || dirname(dir) === dir) break;
    }
    const skills = lstatSync("skills", { bigint: true });
    if (!skills.isDirectory()) return;
    hash.update([skills.dev, skills.ino, skills.ctimeNs].join(":"));
    const entries = readdirSync("skills", { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isSymbolicLink()) return;
      if (!entry.isDirectory()) continue;
      hash.update(JSON.stringify(entry.name));
      const dir = join("skills", entry.name);
      record(join(dir, "SKILL.md"), true);
      record(join(dir, "agents/openai.yaml"), true);
    }
    return hash.digest("hex");
  } catch {
    return;
  }
}

export function gateRecipe(command: string, argv: readonly string[]) {
  if (command !== "node" && command !== process.execPath) return;
  if (argv.length !== 3 || argv[0] !== "--test" || argv[1] !== "--test-isolation=none" || argv[2] !== SPEC) return;
  if (Object.keys(process.env).some(key => /^(?:LD_|DYLD_|NODE_)/.test(key) && key !== "NODE_COMPILE_CACHE")) return;
  const initial = snapshot(command);
  if (!initial) return;
  const environment = JSON.stringify(process.env);
  return () => environment === JSON.stringify(process.env) && initial === snapshot(command);
}
