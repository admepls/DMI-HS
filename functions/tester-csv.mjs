// Turns a Realtime Database JSON export into the tester email list for Play Console.
// Usage: node tester-csv.mjs <export.json> > testers.csv
import { readFileSync } from "node:fs";
import { testerCsv } from "./tester-requests.mjs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node tester-csv.mjs <export.json> > testers.csv");
  process.exit(1);
}
process.stdout.write(testerCsv(JSON.parse(readFileSync(file, "utf8"))));
