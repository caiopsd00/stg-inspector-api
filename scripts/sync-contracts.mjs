// The rules shared by the three projects are written here, in contracts/, and
// copied unchanged to the web and the mobile. Never edit a copy.
//   npm run contracts:sync    copies
//   npm run contracts:check   fails when a copy is different
// A repository that is not beside this one is skipped.
import fs from "node:fs/promises";
import path from "node:path";

const copies = [
  "../stg-system-web/src/contracts",
  "../stg-inspector-mobile/src/contracts/shared",
];
const root = path.resolve(import.meta.dirname, "..");
const check = process.argv.includes("--check");
const files = (await fs.readdir(path.join(root, "contracts"))).sort();
const read = (file) => fs.readFile(file, "utf8").catch(() => null);

for (const copy of copies) {
  const target = path.resolve(root, copy);
  const repository = path.resolve(root, copy.split("/").slice(0, 2).join("/"));
  if (!(await fs.stat(repository).catch(() => null))) continue;
  await fs.mkdir(target, { recursive: true });
  for (const file of files) {
    const source = path.join(root, "contracts", file);
    if (!check) await fs.copyFile(source, path.join(target, file));
    else if ((await read(source)) !== (await read(path.join(target, file)))) {
      console.error("Cópia diferente:", path.join(copy, file));
      process.exitCode = 1;
    }
  }
  if (!check) console.log("Contratos atualizados:", copy);
}
if (process.exitCode) console.error("Execute npm run contracts:sync na API.");
