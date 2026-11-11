/**
 * DEMO ONLY: fills the simulated university database with test student accounts.
 *
 *   npm run seed:university -w @uni-voting/backend
 *
 * Uses MONGODB_URI and MOCK_UNIVERSITY_DB from backend/.env. All accounts share one password:
 * MOCK_STUDENT_PASSWORD, or "Student@2026" if unset. Re-running updates the accounts in place.
 */
import { existsSync } from "node:fs";
import { MongoClient } from "mongodb";
import { hashPassword } from "../src/auth/passwords.ts";
import type { MockUniversityStudentDoc } from "../src/university/mock.ts";

if (!process.env.SKIP_DOTENV && existsSync(".env")) process.loadEnvFile(".env");
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI is not set");
const dbName = process.env.MOCK_UNIVERSITY_DB ?? "mock_university";
const password = process.env.MOCK_STUDENT_PASSWORD ?? "Student@2026";

type Seed = Omit<MockUniversityStudentDoc, "passwordHash">;
const students: Seed[] = [
  ...Array.from({ length: 12 }, (_, i): Seed => ({
    _id: `BCS-2022-${String(i + 1).padStart(3, "0")}`,
    name: `Test Student ${i + 1}`,
    program: i % 2 ? "BS Software Engineering" : "BS Computer Science",
    enrollmentStatus: "active"
  })),
  { _id: "BCS-2022-090", name: "Suspended Student", program: "BS Computer Science", enrollmentStatus: "suspended" },
  { _id: "BCS-2018-050", name: "Graduated Student", program: "BS Computer Science", enrollmentStatus: "graduated" }
];

const client = new MongoClient(uri);
await client.connect();
const col = client.db(dbName).collection<MockUniversityStudentDoc>("students");
for (const s of students) {
  await col.replaceOne({ _id: s._id }, { ...s, passwordHash: await hashPassword(password) }, { upsert: true });
}
await client.close();

console.log(`Seeded ${students.length} DEMO students into "${dbName}".students`);
console.log(`Password for every account: ${process.env.MOCK_STUDENT_PASSWORD ? "(MOCK_STUDENT_PASSWORD)" : password}`);
console.table(students.map((s) => ({ universityId: s._id, name: s.name, status: s.enrollmentStatus })));
