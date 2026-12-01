import { duplicate } from '../../shared/errors.js';

/** Partial unique indexes created in `0049_school_name_branch_unique.sql`. */
export const SCHOOL_NAME_BRANCH_INDEX = 'schools_name_branch_uq';
export const SCHOOL_NAME_NO_BRANCH_INDEX = 'schools_name_nobranch_uq';

export function isSchoolIdentityIndex(constraint: string | null): boolean {
  return constraint === SCHOOL_NAME_BRANCH_INDEX || constraint === SCHOOL_NAME_NO_BRANCH_INDEX;
}

/** Branch names are display-only labels; empty strings are stored as NULL. */
export function normalizeSchoolBranch(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * A school name may repeat only when a branch name tells the schools apart.
 * Without a branch, the name has to be unique on its own.
 */
export function schoolIdentityDuplicate(branchName: string | null) {
  return branchName
    ? duplicate(
        'A school with this name and branch already exists. Use a different branch name.',
        [
          {
            path: 'branchName',
            message: 'This school name and branch are already registered.',
          },
        ],
      )
    : duplicate(
        'A school with this name already exists. Add a branch name so the two schools can be told apart.',
        [
          {
            path: 'schoolName',
            message: 'This school name is already taken. Add a branch name to use it.',
          },
        ],
      );
}
