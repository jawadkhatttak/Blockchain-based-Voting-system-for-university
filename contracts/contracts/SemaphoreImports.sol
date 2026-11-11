// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

// Forces Hardhat to compile the Semaphore contracts so tests can deploy a local copy.
// On Sepolia we use Semaphore's official deployment instead (see scripts/deploy.ts).
import {Semaphore} from "@semaphore-protocol/contracts/Semaphore.sol";
import {SemaphoreVerifier} from "@semaphore-protocol/contracts/base/SemaphoreVerifier.sol";
import {PoseidonT3} from "poseidon-solidity/PoseidonT3.sol";
