/** Copies the compiled TederaMarket ABI into the web app without deploying. */
import { artifacts } from "hardhat";
import * as fs from "fs";
import * as path from "path";

async function main() {
  const artifact = await artifacts.readArtifact("TederaMarket");
  const target = path.join(__dirname, "..", "..", "..", "apps", "web", "lib", "contracts", "TederaMarket.json");
  fs.writeFileSync(target, JSON.stringify({ abi: artifact.abi }, null, 2) + "\n");
  console.log(`ABI written to ${target}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
