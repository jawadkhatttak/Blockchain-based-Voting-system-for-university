import type { Collection, Db } from "mongodb";
import { burnPasswordCheck, verifyPassword } from "../auth/passwords.ts";
import { normalizeUniversityId, type UniversityProvider, type UniversityStudent } from "./provider.ts";

/**
 * DEMONSTRATION ONLY. Simulates the university's student system with test accounts kept in a
 * separate database (MOCK_UNIVERSITY_DB). Passwords here belong to the *simulated university*,
 * not to this application. Seed it with `npm run seed:university -w @uni-voting/backend`.
 */
export interface MockUniversityStudentDoc {
  _id: string; // university ID, upper-case
  name: string;
  program: string;
  enrollmentStatus: "active" | "suspended" | "graduated";
  passwordHash: string;
}

export class MockUniversityProvider implements UniversityProvider {
  readonly #students: Collection<MockUniversityStudentDoc>;

  constructor(db: Db) {
    this.#students = db.collection<MockUniversityStudentDoc>("students");
  }

  async authenticate(universityId: string, password: string): Promise<UniversityStudent | null> {
    const doc = await this.#students.findOne({ _id: normalizeUniversityId(universityId) });
    if (!doc) {
      await burnPasswordCheck(password);
      return null;
    }
    return (await verifyPassword(password, doc.passwordHash)) ? toStudent(doc) : null;
  }

  async lookup(universityId: string): Promise<UniversityStudent | null> {
    const doc = await this.#students.findOne({ _id: normalizeUniversityId(universityId) });
    return doc ? toStudent(doc) : null;
  }
}

function toStudent(doc: MockUniversityStudentDoc): UniversityStudent {
  return { universityId: doc._id, name: doc.name, program: doc.program, eligible: doc.enrollmentStatus === "active" };
}
