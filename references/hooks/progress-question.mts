const MAX_CHARACTERS = 100;
const HIDDEN_MARK = "\u0001";
const FENCED_CODE = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|$(?![\s\S]))/gm;
const CODE_SPAN = /(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)/g;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)]|[A-Z][.)])\s+/;
const HANDOFF = /^\s*(?:#+\s*)?\**Handoff\**:?\**\s*$/im;
const AWAITING = /^[\s>#*+-]*\**\s*Awaiting you\b[:*\s]*(.*)$/i;
const NOTHING = /^(?:none|nothing|no\b|n\/a)/i;
const SLOT = /^[\s>#*+-]*\*\*[A-Z][\w ]*:?\*\*/;
const COMMAND_LINE = /^\/[a-z][\w:-]*(?:\s|$)/;
const QUESTION_END = /\?["')\]*_”’]*$/;
const SENTENCE_START = /(?<=[.!?…:]["')\]*_”’]*)\s+(?=[^\s])/;

export function shortLine(text: string): string {
  const line = text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ")
    .replace(LIST_ITEM, "")
    .trim();
  const characters = [...line];
  return characters.length <= MAX_CHARACTERS ? line : `${characters.slice(0, MAX_CHARACTERS - 1).join("").trimEnd()}…`;
}

function awaitedItem(lines: readonly string[]): string {
  const index = lines.findLastIndex((line) => AWAITING.test(line));
  if (index === -1) return "";
  const following = lines.slice(index + 1).find((line) => line.trim() !== "") ?? "";
  const item = AWAITING.exec(lines[index])?.[1] || (SLOT.test(following) ? "" : following);
  return NOTHING.test(item.replace(LIST_ITEM, "").trim()) ? "" : item;
}

function closingQuestion(prose: string): string {
  const lines = prose.trimEnd().split("\n");
  const hasHandoff = HANDOFF.test(prose);
  const followsQuestion = (line: string) =>
    line.trim() === "" || COMMAND_LINE.test(line) || (!hasHandoff && LIST_ITEM.test(line) && !QUESTION_END.test(line.trimEnd()));
  while (lines.length > 1 && followsQuestion(lines.at(-1) ?? "")) lines.pop();
  const paragraph = lines.slice(lines.findLastIndex((line) => line.trim() === "") + 1);
  if (hasHandoff && (HANDOFF.test(paragraph.join("\n")) || /^(?:\s|[-*+]\s)/.test(paragraph[0] ?? ""))) return "";
  return paragraph.join(" ").split(SENTENCE_START).findLast((sentence) => QUESTION_END.test(sentence)) ?? "";
}

export function pendingQuestion(message: string): string {
  const prose = message.replace(FENCED_CODE, "").replace(CODE_SPAN, (_span, _ticks, code: string) => code.replaceAll("?", HIDDEN_MARK));
  const question = closingQuestion(prose) || awaitedItem(prose.split("\n"));
  return shortLine(question.replaceAll(HIDDEN_MARK, "?"));
}
