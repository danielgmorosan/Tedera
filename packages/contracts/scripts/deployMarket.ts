/**
 * Deploys the shared TederaMarket contract and copies its ABI into the web app.
 *
 *   TESTNET_PRIVATE_KEY=0x... npx hardhat run scripts/deployMarket.ts --network testnet
 *
 * Deploy once per network, then set NEXT_PUBLIC_TEDERA_MARKET_ADDRESS in the
 * web app's environment to the printed address.
 */
import { ethers, network, artifacts } from "hardhat";
import * as fs from "fs";
import * as path from "path";

async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error(`No deployer key configured for network "${network.name}"`);
  console.log(`Deploying TederaMarket to ${network.name} from ${deployer.address}`);

  const Market = await ethers.getContractFactory("TederaMarket");
  const market = await Market.deploy();
  await market.deployed();
  console.log(`TederaMarket deployed at ${market.address}`);

  const outDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, `${network.name}.json`),
    JSON.stringify({ TederaMarket: market.address, deployedAt: new Date().toISOString() }, null, 2),
  );

  await exportAbi();
  console.log(`\nSet NEXT_PUBLIC_TEDERA_MARKET_ADDRESS=${market.address} in apps/web/.env.local and on Vercel.`);
}

async function exportAbi() {
  const artifact = await artifacts.readArtifact("TederaMarket");
  const target = path.join(__dirname, "..", "..", "..", "apps", "web", "lib", "contracts", "TederaMarket.json");
  fs.writeFileSync(target, JSON.stringify({ abi: artifact.abi }, null, 2));
  console.log(`ABI written to ${path.relative(process.cwd(), target)}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
