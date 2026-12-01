import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { shardCount } from "../ci-test-files.mjs";

const budget = JSON.parse(await readFile(new URL("../../test-budget.json", import.meta.url), "utf8"));
const total = budget.verify + Object.values(budget.journeys).reduce((sum, count) => sum + count, 0);
if (total > budget.cap) throw new Error(`Test budget exceeded: ${total} tests, cap ${budget.cap}`);

async function readCount(file) {
  const count = (await readFile(file, "utf8")).trim();
  if (!/^\d+$/.test(count)) throw new Error(`Missing or invalid Node test count in ${file}`);
  return Number(count);
}

function checkCount(name, actual, expected) {
  if (actual !== expected) {
    throw new Error(`${name} ran ${actual} tests, test-budget.json records ${expected}`);
  }
  console.log(`${name}: ${actual} tests. Suite budget: ${total}/${budget.cap}.`);
}

export async function checkJourneyBudget(journey, file) {
  checkCount(journey, await readCount(file), budget.journeys[journey]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [directory] = process.argv.slice(2);
  if (!directory) throw new Error("Usage: node scripts/ci/test-budget.mjs SHARD_COUNT_DIRECTORY");
  const counts = await Promise.all(Array.from({ length: shardCount }, (_, shard) => readCount(join(directory, `shard-${shard}.txt`))));
  checkCount("Verify", counts.reduce((sum, count) => sum + count, 0), budget.verify);
}
