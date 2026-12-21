import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LibrarySeedData } from "@tranquility/shared";
import { BookBlobStore } from "../../src/main/core/book-blob-store.js";
import {
  SqliteLibraryRepository,
  type SqliteLibraryRepositoryOptions,
} from "../../src/main/core/sqlite-library-repository.js";
import { TEST_LIBRARY_SEED } from "./library-fixtures.js";
import { createZipBuffer } from "./zip-test-helper.js";

export type OpenSqliteRepositoryOptions = Omit<
  SqliteLibraryRepositoryOptions,
  "userDataDir" | "blobStore" | "seed"
> & {
  userDataDir?: string;
  blobStore?: BookBlobStore;
  /** Pass null to omit the explicit seed and use the built-in starter catalog. */
  seed?: LibrarySeedData | null;
};

export function createSqliteRepositoryHarness(prefix = "tranquility-sqlite-repo-") {
  const tempDirs: string[] = [];
  const openRepos: SqliteLibraryRepository[] = [];

  const createTempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  const openRepository = async ({
    userDataDir = createTempDir(),
    blobStore = new BookBlobStore(userDataDir),
    seed = TEST_LIBRARY_SEED,
    ...options
  }: OpenSqliteRepositoryOptions = {}) => {
    const repo = await SqliteLibraryRepository.open({
      ...options,
      userDataDir,
      blobStore,
      ...(seed === null ? {} : { seed }),
    });
    openRepos.push(repo);
    return { repo, userDataDir, blobStore };
  };

  const forgetRepository = (repo: SqliteLibraryRepository): void => {
    const index = openRepos.indexOf(repo);
    if (index >= 0) {
      openRepos.splice(index, 1);
    }
  };

  const cleanup = (): void => {
    while (openRepos.length > 0) {
      openRepos.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  };

  return { createTempDir, openRepository, forgetRepository, cleanup };
}

export function createMinimalEpubBuffer(title: string, author: string, subject: string): Buffer {
  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:subject>${subject}</dc:subject>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
  return createZipBuffer([
    { name: "META-INF/container.xml", data: container },
    { name: "content.opf", data: opf },
    { name: "nav.xhtml", data: "<html/>" },
    { name: "ch1.xhtml", data: "<html/>" },
  ]);
}

export function createExplodedEpubEntries(
  title: string,
  author: string,
  subject: string,
  coverBytes: Uint8Array,
): Array<{ name: string; data: string | Uint8Array }> {
  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:subject>${subject}</dc:subject>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
  return [
    { name: "mimetype", data: "application/epub+zip" },
    { name: "META-INF/container.xml", data: container },
    { name: "OEBPS/content.opf", data: opf },
    { name: "OEBPS/nav.xhtml", data: "<html/>" },
    { name: "OEBPS/ch1.xhtml", data: "<html/>" },
    { name: "OEBPS/images/cover.png", data: coverBytes },
  ];
}
