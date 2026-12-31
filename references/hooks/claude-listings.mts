import { readFileSync } from "node:fs";
import { shellSegments } from "./kit-reads.mts";

const PROCESSES = "This listing can print secrets from the environment of other processes, and the session log keeps them. Find the IDs with pgrep -f '<text>', then run ps -o pid=,etime=,ucomm= -p <IDs>.";
const VARIABLES = "This listing prints the value of every variable, and the session log keeps them. For the names alone, run awk 'BEGIN{for (k in ENVIRON) print k}'.";
const NAMELESS_OPERANDS = /(?:^| )(?:(?:\d*|&)[<>]+\|?&? ?\S+|-0|--(?:null)?|-u ?\S+|--unset[= ]\S+|\w+=[^\s(`]*)(?= |$)/g;
const ENVIRONMENTS = /^[^\W\doOptU]*e\w*(?= |$)|(?:^| )(?:-[^\WoOptuUgG]*E|[auxw]*e[auxw]*(?= |$))|^[a-z].* -[^\WoOptuUgG]*e/;

function refusal(segment: string[]): string[] {
  const [program, ...operands] = segment.slice(segment.findIndex((word) => !/^\w+=/.test(word)));
  switch (program) {
    case "pgrep": {
      const flags = operands.filter((operand) => /^-[A-Za-z]+$/.test(operand)).join("");
      return flags.includes("f") && flags.includes("l") ? [PROCESSES] : [];
    }
    case "ps":
      return ENVIRONMENTS.test(operands.join(" ")) ? [PROCESSES] : [];
    case "env":
    case "printenv":
      return operands.join(" ").replace(NAMELESS_OPERANDS, "") === "" ? [VARIABLES] : [];
    default:
      return [];
  }
}

const reasons = new Set(shellSegments(JSON.parse(readFileSync(0, "utf8")).tool_input.command).flatMap(refusal));
if (reasons.size) {
  console.log(JSON.stringify({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: [...reasons].join(" ") },
  }));
}
