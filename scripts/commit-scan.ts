#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fstatSync, writeSync } from "node:fs";

const USAGE = "usage: node scripts/commit-scan.ts [--require-clean]";

const SCAN_PROGRAM = String.raw`(
  set -o pipefail || exit 1
  export LC_ALL=C
  command git -c core.quotePath=false -c diff.relative=false diff --cached --name-status --no-renames --ignore-submodules=none |
    command awk -F '\t' '
      { print "coverage", $0 }
      $1 != "D" && tolower($2) ~ /(^"?|\/)(\.env(\..*)?|\.netrc|\.npmrc|\.pypirc|credentials?(\..*)?|secrets?(\..*)?|id_(rsa|dsa|ecdsa|ed25519)|[^\/]+\.(pem|key|p12|pfx|pk8|ppk|der|jks|keystore|bks|kdbx))"?$/ &&
          tolower($2) !~ /(^"?|\/)\.env(\.[^\/]*)?\.(example|sample|template)"?$/ {
        print "credential file", $2
      }' || exit 1
  command git -c core.quotePath=false -c diff.relative=false diff --cached --no-renames --text --no-ext-diff --no-textconv --no-color --src-prefix=a/ --dst-prefix=b/ --submodule=short -U0 |
    command tr '\000' '\001' |
    command awk '
      function rep(c, n,   r) { r = ""; while (n-- > 0) r = r c; return r }
      BEGIN {
        tok = "-----begin [a-z0-9 -]*private key( block)?-----|github_pat_|glpat-|xox[baprs]-"
        tok = tok "|(^|[^a-z0-9])(gh[pousr]_|[rs]k_(live|test)_|xapp-|sk-" rep("[a-z0-9_-]", 12) "|(akia|asia)" rep("[a-z0-9]", 16)
        tok = tok "|aiza" rep("[a-z0-9_-]", 20) "|ya29[.]" rep("[a-z0-9_-]", 20) "|hf_" rep("[a-z0-9]", 20) "|npm_" rep("[a-z0-9]", 10) ")"
        tok = tok "|://[^/[:space:]:@]+:[^/[:space:]@]+@|bearer[[:space:]]+" rep("[a-z0-9._~+/=-]", 16)
        tok = tok "|eyj[a-z0-9_-]+[.]eyj|hooks[.]slack[.]com/services/"
        tok = tok "|<(pass(word|wd)?|secret|token|(api|access|account|private)[_-]?key)>[^<[:space:]]"
      }
      /^diff --git / { file = $0; hunk = 0; next }
      !hunk && /^\+\+\+ "?b\// { file = substr($0, 5); sub(/b\//, "", file); sub(/\t$/, "", file); next }
      /^@@ / { line = $3 + 0; hunk = 1; next }
      hunk && (/^ / || $0 == "") { line++; next }
      hunk && /^\+/ {
        r = tolower(substr($0, 2))
        s = r
        gsub(/\001/, "", s)
        sub(/^(\377\376|\376\377|\357\273\277)/, "", s)
        if (r ~ tok || s ~ tok ||
            s ~ /(pass(word|wd)?|token|secret|authorization|(api|access|account|private)[_-]?key)[a-z0-9_-]*["\047[:space:]]*[:=][[:space:]]*[^[:space:]]/)
          print "secret", file, line
        if (s ~ /(^|[^a-z0-9_$])(console[[:space:]]*\.[[:space:]]*(log|debug|trace)|debugger)([^a-z0-9_$]|$)|(^|[^a-z0-9_$.])(print|breakpoint|dbg!)[[:space:]]*\(|pdb[.]set_trace|binding[.]pry/ ||
            tolower(file) !~ /\.(md|mdx|txt)"?[[:space:]]*$/ &&
            (tolower(file) !~ /\.(c|h|cc|cpp|hpp|m|cs)"?[[:space:]]*$/ ||
              s !~ /^[[:space:]]*#(define|undef|if|ifn?def|elif|else|endif|include|import|pragma|error|warning|line)([^a-z0-9_]|$)/) &&
            s !~ /^[[:space:]]*(--[^[:space:]]|\*[[:space:]]*@)/ &&
            s ~ /^[[:space:]]*(\/\*|<!--|\/\/|#|--|\*).*([(){};=]|=>|[[:space:]](return|import|from|def|class|const|let|var|if|for|while|throw)[[:space:]])/)
          print "debug", file, line
        line++
      }'
)`;

function scan(): Buffer {
  const { error, signal, status, stdout } = spawnSync("bash", ["--norc", "-p", "-c", SCAN_PROGRAM], {
    maxBuffer: Infinity,
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (error) throw new Error(`cannot run bash: ${error.message}`);
  if (signal) throw new Error(`scan stopped by ${signal}`);
  if (status !== 0) throw new Error(`scan failed with status ${status}`);
  return stdout;
}

function writeOutput(output: Buffer): void {
  if (!fstatSync(1).isFile()) {
    process.stdout.write(output);
    return;
  }
  for (let written = 0; written < output.length;) written += writeSync(1, output, written);
}

function fail(err: unknown): void {
  console.error(`[commit-scan] ${(err as Error).message}`);
  process.exitCode = 2;
}

process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code !== "EPIPE" && err.code !== "ENOTCONN") fail(err);
});

try {
  const args = process.argv.slice(2);
  const requireClean = args[0] === "--require-clean";
  if (args.length > (requireClean ? 1 : 0)) throw new Error(USAGE);
  const output = scan();
  writeOutput(output);
  if (requireClean && /^(?!coverage )./m.test(output.toString("latin1"))) process.exitCode = 1;
} catch (err) {
  fail(err);
}
