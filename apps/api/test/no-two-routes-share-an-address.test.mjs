/**
 * No two routes mounted on the same prefix claim the same method and path.
 *
 * Hono answers with the first route mounted, so the second is never reached and
 * nothing says so. Found by clicking through the app on 16 Dec 2026: the new
 * Leads page asked GET /api/organizations/:slug/leads, which the personal-phone
 * leads in employees.ts had answered since long before. The page got the old
 * list: no Bayut or form lead ever showed, and an admin never saw the lead
 * forms. Each route's own tests mounted it alone, so all of them passed.
 *
 * Read from the source, like the other door tests: the import names in
 * index.ts, the order of app.route(...), and each route file's
 * <name>.<method>("path") calls. Parameters are compared by position, so
 * "/:slug/leads" and "/:org/leads" are the same address.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const index = readFileSync(join(src, "index.ts"), "utf8");

function routeFiles() {
  const files = new Map();
  for (const [, names, file] of index.matchAll(/import \{([^}]+)\} from "\.\/routes\/([\w-]+)\.js"/g)) {
    for (const name of names.split(",")) files.set(name.trim().split(" as ").pop(), file);
  }
  return files;
}

test("no two mounted routes answer the same method and path", () => {
  const files = routeFiles();
  const first = new Map();
  const clashes = [];
  let checked = 0;
  for (const [, prefix, name] of index.matchAll(/app\.route\("([^"]+)", (\w+)\)/g)) {
    const file = files.get(name);
    if (!file) continue;
    const text = readFileSync(join(src, "routes", `${file}.ts`), "utf8");
    for (const [, method, path] of text.matchAll(new RegExp(`\\b${name}\\.(get|post|put|patch|delete)\\(\\s*"([^"]+)"`, "g"))) {
      const key = `${method.toUpperCase()} ${prefix}${path.replace(/:\w+/g, ":p")}`;
      checked += 1;
      const earlier = first.get(key);
      if (earlier && earlier !== name) clashes.push(`${key}: ${earlier} answers it, so ${name}'s is never reached`);
      else if (!earlier) first.set(key, name);
    }
  }
  assert.ok(checked > 300, `read the routes (${checked} found)`);
  assert.deepEqual(clashes, []);
});
