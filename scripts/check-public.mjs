// Report file names only. Never echo potential credentials to build logs.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const blocked = /(?:^|\/)(?:\.env(?:\..*)?|secrets|id_rsa|id_ed25519|client_secret[^/]*\.json|credentials\.json|config\.json|cv\.(?:txt|pdf)|[^/]+\.(?:pem|key|p12|pfx|sklog))(?:\/|$)/i;
const token = /(?:sk-(?:or-v1-|proj-|ant-)?[\w-]{32,}|GOCSPX-[\w-]{20,}|AIza[\w-]{35}|gh[pousr]_[\w]{32,}|github_pat_[\w]{40,}|AKIA[A-Z0-9]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|sky_[\w-]{43}\b|(?:api[_-]?key|client_secret|password)["']?\s*[:=]\s*["'][^\s"']{24,}["'])/i;
let checked = 0;
function check(name, bytes) {
  checked++;
  if (blocked.test(name.replaceAll("\\","/")) || token.test(bytes.toString("latin1"))) {
    console.error("Review before publication:",name);
    process.exitCode = 1;
  }
}
const archive = process.argv[2];
if (archive) {
  const asar = createRequire(import.meta.url)("@electron/asar");
  for (const file of asar.listPackage(archive)) {
    const name = file.slice(1);
    if (!asar.statFile(archive,name).files) check(name,asar.extractFile(archive,name));
  }
} else {
  const files = execFileSync("git",["ls-files","-z"],{encoding:"utf8"}).split("\0").filter(Boolean);
  for (const file of files) check(file,readFileSync(file));
}
console.log("Checked",checked,"files");
