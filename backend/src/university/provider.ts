/**
 * The university's authentication/eligibility service.
 *
 * This project uses MockUniversityProvider (a clearly separate demo database). A real deployment
 * would implement this interface against the university's SSO / student-records API. Either way,
 * this application never stores student passwords.
 */
export interface UniversityStudent {
  universityId: string;
  name: string;
  program: string;
  /** Eligible to vote according to the university (e.g. enrolled and active). */
  eligible: boolean;
}

export interface UniversityProvider {
  /** Returns the student if the credentials are valid, otherwise null. */
  authenticate(universityId: string, password: string): Promise<UniversityStudent | null>;
  /** Current record for an already-authenticated student (used to re-check eligibility). */
  lookup(universityId: string): Promise<UniversityStudent | null>;
}

/** University IDs are compared case-insensitively and stored upper-case. */
export function normalizeUniversityId(id: string): string {
  return id.trim().toUpperCase();
}
