import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];

function read(relativePath) {
  const fullPath = join(repoRoot, relativePath);
  if (!existsSync(fullPath)) {
    errors.push(`Missing required documentation file: ${relativePath}`);
    return "";
  }
  const content = readFileSync(fullPath, "utf-8");
  if (!content.trim()) {
    errors.push(`Required documentation file is empty: ${relativePath}`);
  }
  return content;
}

function workflowStep(lines, name) {
  const start = lines.findIndex((line) => line.trim() === `- name: ${name}`);
  if (start === -1) {
    return null;
  }
  const stepLines = [lines[start]];
  for (let index = start + 1; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (trimmed.startsWith("- name:") || trimmed.startsWith("- uses:")) {
      break;
    }
    stepLines.push(lines[index]);
  }
  return stepLines;
}

const readme = read("README.md");
const glossary = read("GLOSSARY.md");
const cloudSyncDoc = read("docs/cloud-sync-google-drive.md");
const sharedCloudSyncDoc = read("docs/cloud-sync.md");
const pipelineDoc = read("docs/agents/pipeline.md");
const releasePrelude = read("docs/releases/v0.1.0.md");
const releaseAdr = read("docs/adr/0005-notify-only-public-releases-ad-hoc-macos-builds.md");
const nativeReadme = read("apps/desktop/native/macos/README.md");

for (const heading of [
  "## Setup",
  "## Development & Mock Mode",
  "## Cutting a release",
  "## First `v0.1.0` release smoke checklist",
  "## Google Drive Cloud Sync (OAuth)",
  "## Pronunciation Lexicon",
  "## MCP Integration",
]) {
  if (!readme.includes(heading)) {
    errors.push(`README.md is missing required section heading: ${heading}`);
  }
}

for (const term of ["**Dictation Engine**:", "**Speech Engine**", "**Cloud Summary**:"]) {
  if (!glossary.includes(term)) {
    errors.push(`GLOSSARY.md is missing canonical domain term: ${term}`);
  }
}

for (const mode of [
  "hotkeys",
  "capture",
  "check",
  "dictation-check",
  "dictation-prepare",
  "dictation",
  "dictation-request-speech",
  "inject",
  "now-playing",
]) {
  if (!nativeReadme.includes(mode)) {
    errors.push(`apps/desktop/native/macos/README.md is missing helper mode: ${mode}`);
  }
}

for (const topic of ["MediaPlayer", "MPNowPlayingInfoCenter", "MPRemoteCommandCenter"]) {
  if (!nativeReadme.includes(topic)) {
    errors.push(`apps/desktop/native/macos/README.md is missing Now Playing topic: ${topic}`);
  }
}

for (const heading of ["## Considered Options", "## Consequences"]) {
  if (!releaseAdr.includes(heading)) {
    errors.push(`ADR 0005 is missing required section heading: ${heading}`);
  }
}

if (/[ \t]+$/m.test(releasePrelude)) {
  errors.push("docs/releases/v0.1.0.md contains trailing whitespace");
}

for (const token of [
  "PKCE",
  "appDataFolder",
  "safeStorage",
  "Cloud Summary",
  "books and voices stored in the cloud",
  "unreferenced blobs",
  "iCloud Drive",
  "Another Folder",
  "manual verification gate",
]) {
  if (!cloudSyncDoc.includes(token)) {
    errors.push(`docs/cloud-sync-google-drive.md is missing required contract topic: ${token}`);
  }
}
for (const token of [
  "Cloud Summary",
  "books and voices stored in the cloud",
  "unreferenced blobs",
  "iCloud Drive",
  "Another Folder",
  "manual verification gate",
  "TRANQUILITY_REAL_PROVIDER_CHECK=1",
  "In production",
  "basic/brand verification",
  "tombstone",
  "File Provider",
  "dataless",
  "Tranquility/devices",
  "Tranquility/blobs",
]) {
  if (!sharedCloudSyncDoc.includes(token)) {
    errors.push(`docs/cloud-sync.md is missing required contract topic: ${token}`);
  }
}
if (!sharedCloudSyncDoc.toLowerCase().includes("read-only")) {
  errors.push("docs/cloud-sync.md must document read-only Cloud Summary");
}
for (const token of ["docs/cloud-sync.md", "In production", "basic/brand verification"]) {
  if (!pipelineDoc.includes(token)) {
    errors.push(`docs/agents/pipeline.md is missing required cloud sync topic: ${token}`);
  }
}
if (!readme.includes("docs/cloud-sync-google-drive.md")) {
  errors.push("README.md must link docs/cloud-sync-google-drive.md");
}
if (!readme.includes("docs/cloud-sync.md")) {
  errors.push("README.md must link docs/cloud-sync.md");
}
for (const token of [
  "Cloud Summary",
  "books and voices stored in the cloud",
  "unreferenced blobs",
  "iCloud Drive",
]) {
  if (!readme.includes(token)) {
    errors.push(`README.md is missing required cloud sync topic: ${token}`);
  }
}

const secretScannedFiles = [
  "README.md",
  "docs/cloud-sync-google-drive.md",
  "docs/cloud-sync.md",
  "docs/agents/pipeline.md",
  "apps/desktop/.env.example",
  "apps/desktop/electron.vite.config.ts",
  "apps/desktop/vitest.config.ts",
  "apps/desktop/src/main/core/google-drive-oauth.ts",
  ".github/workflows/ci.yml",
  ".github/workflows/release.yml",
];
for (const relativePath of secretScannedFiles) {
  const content = read(relativePath);
  if (/GOCSPX|ya29\./.test(content)) {
    errors.push(`Committed OAuth secret token found in ${relativePath}`);
  }
}

const viteConfig = read("apps/desktop/electron.vite.config.ts");
if (!viteConfig.includes("__TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET__")) {
  errors.push("electron.vite.config.ts must define the injected OAuth client secret global");
}
const vitestConfig = read("apps/desktop/vitest.config.ts");
if (
  !vitestConfig.includes("__TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET__") ||
  !vitestConfig.includes("test-installed-app-client-secret")
) {
  errors.push("vitest.config.ts must define the deterministic test OAuth client secret global");
}
const envExample = read("apps/desktop/.env.example");
if (!envExample.includes("TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET=")) {
  errors.push("apps/desktop/.env.example must document TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET");
}

const releaseWorkflow = read(".github/workflows/release.yml");
if (
  !releaseWorkflow.includes(
    "TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET: ${{ secrets.TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET }}",
  )
) {
  errors.push("release.yml must wire the TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET repository secret");
}
if (!releaseWorkflow.includes("Missing TRANQUILITY_GOOGLE_OAUTH_CLIENT_SECRET repository secret")) {
  errors.push("release.yml must fail clearly when the OAuth client secret is empty");
}

const ciWorkflow = read(".github/workflows/ci.yml");
const ciLines = ciWorkflow.split(/\r?\n/);
if (!ciLines.some((line) => line.trim() === "runs-on: macos-15-intel")) {
  errors.push("ci.yml verify job must run on macos-15-intel");
}
const compileStep = workflowStep(ciLines, "Compile macOS helper");
if (
  !compileStep?.some(
    (line) => line.trim() === "run: pnpm --filter @tranquility/desktop build:macos-helper",
  )
) {
  errors.push("ci.yml must compile the macOS helper without signing secrets");
}
if (compileStep?.some((line) => /secrets\.|APPLE_|CSC_|notar/i.test(line))) {
  errors.push("ci.yml macOS helper compile step must not use signing secrets or notarization");
}
const testStep = workflowStep(ciLines, "Test");
if (!testStep?.some((line) => line.trim() === "run: pnpm test")) {
  errors.push("ci.yml must run the workspace test gate in a Test step");
}
const e2eStep = workflowStep(ciLines, "E2E");
if (!e2eStep?.some((line) => line.trim() === "run: pnpm test:e2e")) {
  errors.push("ci.yml must run E2E in an E2E step");
}

const adrFiles = existsSync(join(repoRoot, "docs/adr"))
  ? readdirSync(join(repoRoot, "docs/adr"))
  : [];
if (adrFiles.some((file) => /dictation|stt/i.test(file))) {
  errors.push("Dictation must stay documented in existing ADRs; do not add a dictation ADR");
}

if (errors.length > 0) {
  console.error("Documentation lint failed:");
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}
console.log("Documentation lint passed.");
