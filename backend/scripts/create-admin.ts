/**
 * Creates (or resets the password of) an administrator account.
 *
 *   npm run create-admin -w @uni-voting/backend -- <username>
 *
 * The password comes from ADMIN_PASSWORD (min 12 chars). If unset, a random one is generated and
 * printed once. Only a scrypt hash is stored.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { MongoClient } from "mongodb";
import { hashPassword } from "../src/auth/passwords.ts";
import type { AdminDoc } from "../src/db.ts";

if (!process.env.SKIP_DOTENV && existsSync(".env")) process.loadEnvFile(".env");
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI is not set");
const username = process.argv[2]?.trim();
if (!username || !/^[A-Za-z0-9._-]{3,64}$/.test(username)) throw new Error("usage: create-admin <username> (3-64 chars: letters, digits, . _ -)");

const generated = !process.env.ADMIN_PASSWORD;
const password = process.env.ADMIN_PASSWORD ?? randomBytes(15).toString("base64url");
if (password.length < 12) throw new Error("ADMIN_PASSWORD must be at least 12 characters");

const client = new MongoClient(uri);
await client.connect();
await client
  .db(process.env.MONGODB_DB ?? "voting_app")
  .collection<AdminDoc>("admins")
  .updateOne({ _id: username }, { $set: { passwordHash: await hashPassword(password) }, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
await client.close();

console.log(`Admin "${username}" saved.`);
if (generated) console.log(`Generated password (shown once): ${password}`);
