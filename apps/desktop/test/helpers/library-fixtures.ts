import {
  InMemoryLibraryRepository,
  type InMemoryLibraryRepositoryOptions,
  type LibrarySeedData,
} from "@tranquility/shared";
import {
  TEST_BOOKMARKS,
  TEST_BOOKS,
  TEST_COLLECTIONS,
  TEST_HIGHLIGHTS,
  TEST_LIBRARY_SEED,
  TEST_NOTES,
} from "../../../../packages/shared/test/fixtures.js";

export {
  TEST_BOOKMARKS,
  TEST_BOOKS,
  TEST_COLLECTIONS,
  TEST_HIGHLIGHTS,
  TEST_LIBRARY_SEED,
  TEST_NOTES,
};

export function createTestLibrarySeed(overrides: Partial<LibrarySeedData> = {}): LibrarySeedData {
  return {
    ...structuredClone(TEST_LIBRARY_SEED),
    ...overrides,
  };
}

export function createTestLibraryRepository(
  overrides?: Partial<LibrarySeedData>,
  options?: InMemoryLibraryRepositoryOptions,
): InMemoryLibraryRepository {
  return new InMemoryLibraryRepository(createTestLibrarySeed(overrides), options);
}
