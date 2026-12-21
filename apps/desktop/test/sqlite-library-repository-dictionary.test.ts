import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { createSqliteRepositoryHarness } from "./helpers/sqlite-library-repository-fixtures.js";

describe("SQLite Library repository offline dictionary lookup", () => {
  const { createTempDir, openRepository, cleanup } = createSqliteRepositoryHarness();

  afterEach(cleanup);

  it("looks up definitions offline via the bundled WordNet dictionary and returns clean not-found results", async () => {
    const userDataDir = createTempDir();
    const { repo } = await openRepository({ userDataDir, seed: null });

    expect(await repo.lookupDefinition("  Reflection, ")).toEqual({
      status: "found",
      term: "reflection",
      definition: expect.stringMatching(/calm, lengthy, intent consideration/i),
    });
    expect(await repo.lookupDefinition("Zxyzzyblarg")).toEqual({
      status: "not-found",
      term: "zxyzzyblarg",
      definition: null,
    });
    await expect(repo.lookupDefinition("   ")).rejects.toThrow();
  });
});
