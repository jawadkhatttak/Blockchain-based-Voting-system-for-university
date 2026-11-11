/**
 * Deploys AnonymousVoting.
 *
 *   npx hardhat run scripts/deploy.ts --network sepolia
 *   npx hardhat run scripts/deploy.ts                    (in-process network, for a smoke test)
 *
 * Env (optional):
 *   ELECTION_NAME   name stored on-chain       (default "University Student Election")
 *   ADMIN_ADDRESS   owner of the election      (default: the deployer)
 *
 * On Sepolia it reuses Semaphore's official deployment; elsewhere it deploys a local Semaphore.
 * Writes deployments/<network>.json for the relayer, backend and frontend to read.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { network } from "hardhat";
import { getDeployedContract } from "@semaphore-protocol/utils/networks";

const SEPOLIA_CHAIN_ID = 11155111n;

const { ethers, networkName } = await network.create();
const [deployer] = await ethers.getSigners();
const { chainId } = await ethers.provider.getNetwork();

const electionName = process.env.ELECTION_NAME ?? "University Student Election";
const admin = process.env.ADMIN_ADDRESS ?? deployer.address;
if (!ethers.isAddress(admin)) throw new Error(`ADMIN_ADDRESS is not a valid address: ${admin}`);

console.log(`Network:  ${networkName} (chainId ${chainId})`);
console.log(`Deployer: ${deployer.address}`);
console.log(`Balance:  ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} ETH`);

let semaphoreAddress: string;
let semaphoreStartBlock = 0;

if (chainId === SEPOLIA_CHAIN_ID) {
  const deployed = getDeployedContract("sepolia");
  semaphoreAddress = deployed.address;
  semaphoreStartBlock = deployed.startBlock;
  if ((await ethers.provider.getCode(semaphoreAddress)) === "0x") {
    throw new Error(`No Semaphore contract found at ${semaphoreAddress} on Sepolia`);
  }
  console.log(`Using official Semaphore at ${semaphoreAddress}`);
} else {
  const poseidon = await ethers.deployContract("PoseidonT3");
  const verifier = await ethers.deployContract("SemaphoreVerifier");
  const factory = await ethers.getContractFactory("Semaphore", {
    libraries: { PoseidonT3: await poseidon.getAddress() }
  });
  const semaphore = await factory.deploy(await verifier.getAddress());
  await semaphore.waitForDeployment();
  semaphoreAddress = await semaphore.getAddress();
  console.log(`Deployed local Semaphore at ${semaphoreAddress}`);
}

const voting = await ethers.deployContract("AnonymousVoting", [semaphoreAddress, admin, electionName]);
const receipt = await voting.deploymentTransaction()!.wait();
const votingAddress = await voting.getAddress();

const info = {
  network: networkName,
  chainId: Number(chainId),
  anonymousVoting: votingAddress,
  deployBlock: receipt!.blockNumber,
  deployTx: receipt!.hash,
  semaphore: semaphoreAddress,
  semaphoreStartBlock,
  groupId: (await voting.groupId()).toString(),
  scope: (await voting.scope()).toString(),
  admin,
  electionName,
  deployedAt: new Date().toISOString()
};

mkdirSync("deployments", { recursive: true });
writeFileSync(`deployments/${networkName}.json`, JSON.stringify(info, null, 2) + "\n");

console.log(`AnonymousVoting deployed at ${votingAddress}`);
console.log(`Saved deployments/${networkName}.json`);
