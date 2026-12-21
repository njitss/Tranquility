# Notify-Only Public GitHub Releases with Ad-Hoc macOS Builds

Tranquility ships packaged macOS builds through public GitHub Releases without an Apple Developer Program membership or Apple signing credentials. The desktop app checks the public releases list for a newer stable SemVer release and offers a manual download link only; it does not self-install, and release artifacts are ad-hoc signed arm64 DMG and ZIP builds that users install manually through Gatekeeper.

## Considered Options

- **Apple Developer ID signing and notarization**: Deferred because it requires a paid Apple Developer Program membership and Apple credentials/secrets in CI. It would smooth Gatekeeper launch and enable future signed update paths.
- **Alternative app hosting or a custom update server**: Rejected in favor of public GitHub Releases, which needs no additional infrastructure or credentials and keeps release artifacts and notes publicly auditable.
- **Automatic self-install via `electron-updater` / Squirrel.Mac**: Rejected for ad-hoc builds because an ad-hoc identity cannot reliably update itself and notify-only keeps the app calm, predictable, and free of background downloads or persisted update caches.
- **No update notification**: Rejected because users would have no in-app cue that a newer stable release exists; a quiet notify-only check with a manual link to GitHub Releases is enough.

## Consequences

- **No Apple Developer Program**: Phase 0 requires no Apple Developer Program membership, Developer ID certificates, notarization credentials, or signing secrets; `apps/desktop/electron-builder.yml` uses `identity: "-"`, `hardenedRuntime: false`, and `notarize: false`.
- **Manual Gatekeeper install**: Every release includes a fixed Installation section with Apple Silicon requirement, DMG primary/ZIP steps, System Settings **Privacy & Security → Open Anyway**, trusted-copy `xattr` fallback, and a warning not to disable Gatekeeper globally. Ad-hoc builds are not notarized, so `spctl --assess` and `stapler validate` are expected non-gates.
- **No self-install**: Update checks stay notify-only and in-memory; Tranquility only links to the GitHub Release page and users install releases manually. Because an ad-hoc identity is not a stable Developer ID, macOS may treat later builds as a different app for Keychain and TCC prompts, and automatic in-app updates are not supported.
- **Future `electron-updater` path**: If a Developer ID and notarized distribution are adopted later, the notify-only checker can be extended toward an `electron-updater` path with signed builds and a deliberate decision on automatic updates, without changing the public GitHub Releases assets or versioning flow.
