# Ad-hoc macOS arm64 packaging with electron-builder 26 and Gatekeeper behavior

Research ticket: [#145](https://github.com/njitss/Tranquility/issues/145)

## Summary

Tranquility can produce runnable macOS arm64 DMG and ZIP artifacts on GitHub Actions with **no Apple Developer Program membership and no secrets** by explicitly opting in to electron-builder's ad-hoc signing path:

```yaml
mac:
  identity: "-"
  hardenedRuntime: false
  notarize: false
```

Keep the existing `mac.binaries` list, `beforePack` hook, nested helper/Python `extraResources`, and default macOS targets (`dmg` + `zip`). `@electron/osx-sign` recursively signs the app bundle's nested binaries (including the Swift helper, bundled Python, `.so`/`.dylib` files) with `codesign --sign -`, so no manual post-sign step is required. `codesign --verify --deep --strict` must pass; `spctl --assess` and `xcrun stapler validate` are expected to reject/fail for ad-hoc artifacts and should not be used as pass gates. Users must approve the app through **System Settings → Privacy & Security → Open Anyway** (Apple's documented path); a Terminal `xattr` fallback removes the `com.apple.quarantine` attribute, with the usual security trade-off.

The key caveat is that Tranquility uses the microphone: upstream reports tied to electron-builder ≥26.0.13's ad-hoc signing show that `identity: "-"` with `hardenedRuntime: true` can break microphone/camera capture unless explicit app + inherit entitlements (including `com.apple.security.device.audio-input`) are supplied, while `identity: "-"` with `hardenedRuntime: false` works ([electron-builder #9529](https://github.com/electron-userland/electron-builder/issues/9529)). For Phase 0, disabling hardened runtime is the smallest reliable configuration; there is no notarization benefit to keeping it enabled without a Developer ID.

## Evidence base

This note combines primary documentation/source with a small local signing experiment:

- Repo worktree files: `apps/desktop/electron-builder.yml`, `apps/desktop/package.json`, `apps/desktop/scripts/before-pack.cjs`, `apps/desktop/scripts/bundle-inference-runtime.cjs`, `.github/workflows/ci.yml`, `README.md`.
- Installed electron-builder packages in this workspace: `electron-builder@26.18.0` (`apps/desktop/package.json` declares `^26.18.0`), `app-builder-lib@26.18.0`, `dmg-builder@26.18.0`, `builder-util@26.16.0`, `@electron/osx-sign@1.3.3`.
- Official electron-builder v26 docs: [macOS](https://www.electron.build/v26/docs/mac/), [macOS code signing](https://www.electron.build/v26/docs/features/code-signing/code-signing-mac/), [notarization](https://www.electron.build/v26/docs/features/code-signing/notarization/).
- Apple and Electron docs, linked inline below.
- Local experiment on macOS 27 (arm64) in a temporary directory: ad-hoc signing a tiny Mach-O executable and `.app` bundle with the same `codesign` flag shape used by `@electron/osx-sign`, then running `codesign`, `spctl`, `syspolicy_check`, and `xattr`. **No full Tranquility packaging run was performed in this research worktree**, so the exact generated artifact list and Electron/FastAPI launch behavior still need a Phase 0 CI run.

---

## 1. electron-builder 26 configuration

### Current `apps/desktop/electron-builder.yml`

The current file has:

```yaml
mac:
  category: public.app-category.productivity
  hardenedRuntime: true
  notarize: true
  extraResources:
    - from: native/macos/build/tranquility-macos-helper
      to: native/macos/tranquility-macos-helper
    - from: build/inference
      to: inference
  binaries:
    - Contents/Resources/native/macos/tranquility-macos-helper
    - Contents/Resources/inference/python/bin/python3
    - Contents/Resources/inference/bin/tranquility-avspeech
```

There is no `identity` key and no `publish` config.

### Exact recommended change for Phase 0

```diff
 mac:
   category: public.app-category.productivity
-  hardenedRuntime: true
-  notarize: true
+  identity: "-"
+  hardenedRuntime: false
+  notarize: false
   extraResources:
     - from: native/macos/build/tranquility-macos-helper
       to: native/macos/tranquility-macos-helper
     - from: build/inference
       to: inference
   binaries:
     - Contents/Resources/native/macos/tranquility-macos-helper
     - Contents/Resources/inference/python/bin/python3
     - Contents/Resources/inference/bin/tranquility-avspeech
```

No `afterPack`/`afterSign` signing hook and no `mac.sign` custom function are needed.

### Why `identity: "-"`, not `null` or leaving it unset

The installed electron-builder v26 schema and source document three distinct behaviors ([v26 macOS docs — `identity?`](https://www.electron.build/v26/docs/mac/#identity), [`MacTargetHelper.ts` in `app-builder-lib@26.18.0`](https://github.com/electron-userland/electron-builder/blob/master/packages/app-builder-lib/src/targets/mac/MacTargetHelper.ts)):

| `mac.identity` | Behavior |
| --- | --- |
| Not set | Searches the keychain for a signing certificate; if none is found, signing is skipped. **No automatic ad-hoc fallback** in v26.18.0. |
| `null` | Skips signing entirely (`handleNullIdentity()` logs "skipped macOS code signing"). |
| `"-"` | Explicit ad-hoc signing via `Identity("-", undefined)`; `@electron/osx-sign` receives identity `"-"` and runs `codesign --sign - --force ...` on each nested binary and the outer `.app`. |

The v26 docs state plainly: "Set `identity: null` to skip signing entirely. Set `identity: \"-\"` to use an ad-hoc signature" ([v26 macOS docs](https://www.electron.build/v26/docs/mac/#code-signing)). The Electron code-signing docs also note that unsigned/ad-hoc apps have caveats for Keychain/login items/auto-updater ([Electron Code Signing docs](https://www.electronjs.org/docs/latest/tutorial/code-signing#macos-apis-that-require-code-signing)). Use `identity: "-"` so the bundle contains a complete, internally valid ad-hoc signature chain instead of an unsigned bundle.

`CSC_IDENTITY_AUTO_DISCOVERY=false` is **not required** when `identity: "-"` is set: in `findSigningIdentity`, the `qualifier === "-"` branch constructs the ad-hoc identity directly, without auto-discovery. `CSC_IDENTITY_AUTO_DISCOVERY=false` is the setting to use when you want to *skip* signing with no identity configured ([v26 code-signing docs — Signing Options](https://www.electron.build/v26/docs/features/code-signing/code-signing-mac/#signing-options)); it is harmless but redundant alongside `identity: "-"`. Ensure CI has no `CSC_LINK`, `CSC_KEY_PASSWORD`, `CSC_NAME`, or `APPLE_*` secrets set, so the ad-hoc path is unambiguous.

### `hardenedRuntime` and `notarize`

- **`hardenedRuntime: false`**: v26 docs say ad-hoc signing with `hardenedRuntime: true` (the default) enforces library validation, which rejects pre-signed Electron frameworks carrying Apple's Team ID; the fix is either `hardenedRuntime: false` or `com.apple.security.cs.disable-library-validation` in entitlements ([v26 macOS docs — `hardenedRuntime?`](https://www.electron.build/v26/docs/mac/#hardenedruntime), [v26 code-signing docs — Ad-hoc Signing](https://www.electron.build/v26/docs/features/code-signing/code-signing-mac/#ad-hoc-signing-macidentity--)). electron-builder's own `templates/entitlements.mac.plist` already includes `allow-jit`, `allow-unsigned-executable-memory`, and `disable-library-validation` (`app-builder-lib@26.18.0/templates/entitlements.mac.plist`), so the builder default path may appear to work, but upstream reports show ad-hoc + hardened runtime still caused microphone/camera capture failure on macOS 26.2 until `com.apple.security.device.audio-input` was added to app/inherit entitlements, while `hardenedRuntime: false` worked without extra entitlements ([electron-builder #9529, comments Jan–Mar 2026](https://github.com/electron-userland/electron-builder/issues/9529)). Tranquility declares `NSMicrophoneUsageDescription` and uses microphone/dictation, so `hardenedRuntime: false` is the safer minimal choice for Phase 0. Keeping hardened runtime active later would require explicit `com.apple.security.cs.allow-jit`, `com.apple.security.cs.allow-unsigned-executable-memory`, `com.apple.security.cs.disable-library-validation`, and `com.apple.security.device.audio-input` entitlements for the app and inherited components, with testing on a clean TCC state.
- **`notarize: false`**: notarization requires a Developer ID certificate and rejects ad-hoc signatures ([Apple: Notarizing macOS software before distribution](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) — "Don't use a Mac Distribution, ad hoc, Apple Developer, or local development certificate"; credentials are listed in [v26 macOS docs — `notarize?`](https://www.electron.build/v26/docs/mac/#notarize)). In installed 26.18.0, `notarizeIfProvided()` skips with an info log when `notarize === false`, and otherwise only warns/skips if no `APPLE_*` credentials exist; setting `false` explicitly matches intent and avoids behavior changes in newer 26.x releases where `notarize: true` may be treated as requiring credentials. It also prevents any accidental notarization attempt if credentials exist in an environment.

### `mac.binaries` and nested helper/Python signing

- `mac.binaries` in `app-builder-lib@26.18.0` is resolved relative to the `.app` bundle path (`path.resolve(appPath, entry)` in `src/mac/MacTargetHelper.ts` / `out/mac/MacTargetHelper.js`), so the existing `Contents/Resources/...` entries are correct. They are passed to `@electron/osx-sign` as `opts.binaries`.
- `@electron/osx-sign@1.3.3` signs by walking `Contents` recursively with `walkAsync()`, classifying each file with `isBinaryFile()` and pushing all detected child binaries plus `opts.binaries` into one list, sorting deepest paths first, and invoking `codesign --sign <identity> --force ... --entitlements <entitlements> <path>` for each child and finally for the outer `.app` (`@electron/osx-sign/dist/cjs/sign.js`, `util.js`). This is what covers the Swift helper, `python/bin/python3`, `libpython`, and Python extension `.so`/`.dylib` files under `site-packages`; no separate manual signing pass is needed.
- The three existing `mac.binaries` entries are therefore redundant with `walkAsync` in the normal case, but keeping them is useful as an explicit manifest of executables Tranquility expects to exist and be signed (if one is missing, `codesign` fails). Note the heuristic is `isBinaryFile`, not a Mach-O parser; the package's post-sign verification (`codesign --verify --deep --strict --verbose=2`) is the real completeness check.
- Do not add an `afterSign` hook that manually re-signs the `.app` unless needed; modifying a signed bundle after `osx-sign` invalidates the seal. In particular, avoid `codesign --force --deep --sign -` post-processing: it can change the app/signature state and is not necessary for the config above (a workaround in [#9529](https://github.com/electron-userland/electron-builder/issues/9529) only existed because of the hardened-runtime/microphone problem).
- Entitlements: with no `apps/desktop/build/entitlements.mac.plist` or `entitlements.mac.inherit.plist` in the repo, electron-builder falls back to `templates/entitlements.mac.plist` for the app and nested files. With `hardenedRuntime: false` the `--options runtime` flag is omitted while entitlements are still attached; `codesign --verify` still passes (this is the standard `osx-sign` code path). If custom entitlements are introduced later, provide both app and inherit files.

---

## 2. Build commands, artifact naming, and verification

### Local commands

The existing `dist:mac` script is `electron-vite build && electron-builder --mac --arm64` (`apps/desktop/package.json:11`). Keep it; the ad-hoc config means it no longer needs Developer ID/notarization credentials. On a clean checkout, build the workspace packages first because `@tranquility/shared`, `@tranquility/design-system`, and `@tranquility/mcp-bridge` export `./dist/*.js` (`packages/*/package.json`), which `electron-vite build` consumes:

```bash
pnpm install --frozen-lockfile
pnpm build   # builds shared, design-system, mcp-bridge, and desktop electron-vite outputs
pnpm --filter @tranquility/desktop dist:mac
```

`pnpm build` also runs desktop's `electron-vite build`; `dist:mac` reruns it before `electron-builder`. If avoiding the duplicate build is desired later, the equivalent lower-level command is `pnpm --filter @tranquility/desktop exec electron-builder --mac --arm64 --publish never`, but keeping `dist:mac` as the documented local entry point is simpler.

`--publish never` is optional locally (no `publish` config exists), and is a good guard in CI. The default macOS targets in electron-builder v26 are `zip` and `dmg` (`ElectronFramework.macOsDefaultTargets = ["zip", "dmg"]`; [v26 macOS docs — macOS Target Overview](https://www.electron.build/v26/docs/mac/#macos-target-overview)), so `--mac --arm64` already produces both.

### Output layout and artifact names (26.18.0)

With `directories.output: dist` relative to `apps/desktop`, product name `Tranquility`, version `0.1.0`, and arm64:

| Path | Source of name |
| --- | --- |
| `apps/desktop/dist/mac-arm64/Tranquility.app` | `computeAppOutDir`: `mac-arm64` from platform key + arch suffix (`app-builder-lib@26.18.0/out/platformPackager.js`) |
| `apps/desktop/dist/Tranquility-0.1.0-arm64.dmg` | `DmgTarget` default pattern `${productName}-${bundleShortVersion || version}-${arch}.${ext}` (`dmg-builder@26.18.0/out/dmg.js`) |
| `apps/desktop/dist/Tranquility-0.1.0-arm64-mac.zip` | `ArchiveTarget` default pattern `${productName}-${version}-${arch}-${os}.${ext}` for non-Linux (`app-builder-lib@26.18.0/out/targets/ArchiveTarget.js`) |
| `...dmg.blockmap`, `...zip.blockmap` | `createBlockmap` is called for `dmg` and `zip` (`differentialUpdateInfoBuilder.js`); upload explicit artifact globs if you do not want blockmaps |

If a cleaner ZIP name is wanted, setting `mac.artifactName: "${productName}-${version}-${arch}.${ext}"` makes both artifacts `Tranquility-0.1.0-arm64.{dmg,zip}` (`artifactPatternConfig` in `platformPackager.js`), but this is an optional release-naming choice, not required for ad-hoc packaging. Without it, match both `Tranquility-*-arm64.dmg` and `Tranquility-*-arm64-mac.zip` in CI.

### Verification commands and expected results

Run against the built app and nested binaries:

```bash
APP=apps/desktop/dist/mac-arm64/Tranquility.app

# 1. Full bundle signature must verify (also run by @electron/osx-sign after signing).
codesign --verify --deep --strict --verbose=2 "$APP"

# 2. Ad-hoc marker and no Team ID.
codesign -dv --verbose=4 "$APP" 2>&1
codesign -dv --verbose=4 "$APP/Contents/Resources/native/macos/tranquility-macos-helper" 2>&1
codesign -dv --verbose=4 "$APP/Contents/Resources/inference/bin/tranquility-avspeech" 2>&1
codesign -dv --verbose=4 "$APP/Contents/Resources/inference/python/bin/python3" 2>&1

# 3. Verify nested executables stand on their own, and confirm arm64 architecture.
for bin in \
  "$APP/Contents/MacOS/Tranquility" \
  "$APP/Contents/Resources/native/macos/tranquility-macos-helper" \
  "$APP/Contents/Resources/inference/bin/tranquility-avspeech" \
  "$APP/Contents/Resources/inference/python/bin/python3"; do
  codesign --verify --strict --verbose=2 "$bin"
done
lipo -archs "$APP/Contents/MacOS/Tranquility"
lipo -archs "$APP/Contents/Resources/inference/bin/tranquility-avspeech"
# Python is validated as arm64 by beforePack/bundle-inference-runtime.cjs; can also run:
"$APP/Contents/Resources/inference/bin/tranquility-avspeech" voices

# 4. Verify containers exist / are intact.
hdiutil verify apps/desktop/dist/Tranquility-*-arm64.dmg
unzip -tq apps/desktop/dist/Tranquility-*-arm64-mac.zip
```

Expected `codesign -dv --verbose=4` fields (verified locally on macOS 27 arm64 for an ad-hoc signed binary and app bundle):

```text
CodeDirectory v=20400 size=... flags=0x2(adhoc) hashes=...
Signature=adhoc
TeamIdentifier=not set
```

`codesign --verify --deep --strict --verbose=2` should print `valid on disk` and `satisfies its Designated Requirement` with exit 0. This matches the verification `@electron/osx-sign` runs internally (`sign.js` `verifySignApplication`).

Three checks from the current README must be treated as **expected failures**, not CI gates, for ad-hoc artifacts:

- `spctl --assess --type execute --verbose=4 "$APP"` returns exit 3 (`rejected`) on a local ad-hoc app; my tiny ad-hoc test app produced `rejected` (also after adding a `com.apple.quarantine` xattr, because Gatekeeper does not accept ad-hoc as an identified/notarized developer). Do not require `spctl` acceptance in CI.
- `xcrun stapler validate "$APP"` fails because no notarization ticket exists; skip it for ad-hoc builds.
- `syspolicy_check distribution "$APP"` (macOS 14+) reports `Adhoc Signed App` warning ("This app is adhoc signed. While it may run locally, adhoc signed apps are not suitable for distribution.") and `Notary Ticket Missing` fatal; useful as a diagnostic, not a pass gate. ([Resolving Trusted Execution Problems — Quinn, Apple DTS](https://developer.apple.com/forums/tags/gatekeeper))

### GitHub Actions packaging job (no secrets)

GitHub's current runner reference lists `macos-latest` as arm64 (3 vCPU M1; labels `macos-latest`, `macos-15`, `macos-26` are arm64, while `macos-15-intel`/`macos-26-intel` are Intel) ([GitHub-hosted runners reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)). The helper build script compiles for the host architecture (`swiftc` without `-arch` in `apps/desktop/native/macos/build-helper.sh`), so the packaging job must run on an arm64 runner; assert it to fail fast:

```yaml
  package-macos:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4

      - uses: pnpm/action-setup@v4
        with:
          version: 10

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm

      - uses: astral-sh/setup-uv@v5

      - name: Require Apple Silicon runner
        run: test "$(uname -m)" = "arm64"

      - name: Install JS dependencies
        run: pnpm install --frozen-lockfile

      - name: Build workspace packages
        run: pnpm build

      - name: Package macOS arm64 ad-hoc DMG and ZIP
        env:
          CSC_IDENTITY_AUTO_DISCOVERY: "false"
        run: pnpm --filter @tranquility/desktop dist:mac

      - name: Verify ad-hoc signatures and architecture
        shell: bash
        run: |
          set -euo pipefail
          APP="apps/desktop/dist/mac-arm64/Tranquility.app"
          codesign --verify --deep --strict --verbose=2 "$APP"
          for bin in \
            "$APP/Contents/MacOS/Tranquility" \
            "$APP/Contents/Resources/native/macos/tranquility-macos-helper" \
            "$APP/Contents/Resources/inference/bin/tranquility-avspeech" \
            "$APP/Contents/Resources/inference/python/bin/python3"; do
            codesign --verify --strict --verbose=2 "$bin"
            codesign -dv --verbose=4 "$bin" 2>&1 | grep -F "Signature=adhoc"
          done
          codesign -dv --verbose=4 "$APP" 2>&1 | grep -F "TeamIdentifier=not set"
          lipo -archs "$APP/Contents/MacOS/Tranquility" | grep -F arm64
          lipo -archs "$APP/Contents/Resources/inference/bin/tranquility-avspeech" | grep -F arm64
          "$APP/Contents/Resources/inference/bin/tranquility-avspeech" voices
          hdiutil verify apps/desktop/dist/Tranquility-*-arm64.dmg
          unzip -tq apps/desktop/dist/Tranquility-*-arm64-mac.zip

      - uses: actions/upload-artifact@v4
        with:
          name: tranquility-macos-arm64
          path: |
            apps/desktop/dist/Tranquility-*-arm64.dmg
            apps/desktop/dist/Tranquility-*-arm64-mac.zip
```

Notes for the workflow:

- `CSC_IDENTITY_AUTO_DISCOVERY: "false"` is belt-and-suspenders here; `mac.identity: "-"` already forces ad-hoc signing. No `CSC_LINK`, Apple API key, Apple ID, or keychain credentials are used.
- `beforePack` (`apps/desktop/scripts/before-pack.cjs`) calls `build-helper.sh` and `bundleInferenceRuntime`, which needs `uv` (provided by `astral-sh/setup-uv@v5`) and runs `uv python install 3.12`, `swiftc` for `tranquility-avspeech`, and `uv pip install` into `apps/desktop/build/inference`. The job does not need `uv sync`/`uv.lock` installation for the packaging step itself, because `bundle-inference-runtime.cjs` exports from `services/inference/uv.lock` with `uv export --locked`; running `uv sync --directory services/inference` before packaging is harmless if you reuse the existing CI install sequence.
- `pnpm build` runs before `dist:mac` to populate workspace `dist/` exports; if Phase 0 changes `dist:mac` to build workspace deps itself, the extra step can be folded into the script.
- If you prefer pinning an arm64 image label explicitly, `macos-15` / `macos-26` are arm64 per the runner table; avoid `macos-*-intel`. Keep the `uname -m` check so a future `macos-latest` change cannot silently produce an x64 helper or Python runtime mismatch (the bundler already rejects non-arm64 Python, but the Swift helper is compiled for host architecture).

---

## 3. Gatekeeper behavior and user instructions

### What Apple docs say Gatekeeper checks

Apple's Apple Platform Security guide states: "When a user downloads and opens an app, a plug-in, or an installer package from outside the App Store, Gatekeeper verifies that the software is from an identified developer, is notarized by Apple to be free of known malicious content, and hasn’t been altered. Gatekeeper also requests user approval before opening downloaded software for the first time..." ([Apple Platform Security — Gatekeeper and runtime protection in macOS](https://support.apple.com/guide/security/gatekeeper-and-runtime-protection-sec5599b66df/web)). An ad-hoc signed app has a valid local signature but no Developer ID identity/Team ID and no notarization ticket, so it cannot satisfy Gatekeeper's identified-developer/notarized check. Apple's notarization requirements explicitly exclude ad-hoc certificates ([Notarizing macOS software before distribution](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)).

Apple Support describes the possible user-facing alerts, noting "The warning messages displayed below are examples, and it's possible that you could see a similar message that isn't displayed here" ([Safely open apps on your Mac](https://support.apple.com/en-us/102445)):

- "Alert that Apple cannot check the app for malicious software" (screenshot: "Apple cannot check 'Example App' for malicious software" with Move to Trash / Done).
- "Alert that the app developer cannot be verified" — "If the app developer can't be verified and — in macOS Catalina and later — the app hasn't been notarized by Apple, macOS can't verify that the app is free of malware."
- "Alert that the app will damage your computer or the app is damaged" — Apple says this appears when macOS detects malicious content/revoked authorization, or software "modified or damaged"; known malware is moved to Trash.
- Electron's own code-signing tutorial shows a Sonoma Gatekeeper screenshot captioned "macOS Sonoma Gatekeeper warning: The app is damaged" for an unsigned app ([Electron Code Signing docs](https://www.electronjs.org/docs/latest/tutorial/code-signing)).

Quinn (Apple DTS) explains that the exact alert wording "varies depending on the specific problem, and from release to release of macOS", and that **a quarantined app always invokes Gatekeeper**; if Gatekeeper finds a problem it displays an alert and prevents launch ([Resolving Trusted Execution Problems](https://developer.apple.com/forums/thread/706442), [Apple Developer Forums Gatekeeper tag](https://developer.apple.com/forums/tags/gatekeeper)). For an intact ad-hoc signed Tranquility build, expect macOS to classify it as not notarized / unidentified (not accepted by Gatekeeper); a corrupt download/extraction or broken seal can instead show the "damaged" alert. **We did not capture the exact GUI dialog text on a fresh quarantined macOS install in this research session**, so release notes should describe the macOS behavior by category and give the Apple-documented Open Anyway path plus the quarantine fallback rather than quote one string as guaranteed across macOS 15/26/27.

Local evidence for the signature state (macOS 27 arm64, tiny ad-hoc `.app`): `codesign --verify --deep --strict` succeeds, `spctl --assess --type execute --verbose=4` reports `rejected` (exit 3), and `syspolicy_check distribution` reports `Adhoc Signed App` + `Notary Ticket Missing`. `spctl` rejection is the expected Gatekeeper policy result for ad-hoc code, not a packaging bug.

### Apple's documented "Open Anyway" flow

Apple's current user guide ([Open a Mac app from an unknown developer](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unidentified-developer-mh40616/mac)) says:

1. Try to open the app once (double-click in Finder after dragging it to Applications).
2. Open **Apple menu > System Settings > Privacy & Security**, scroll down and click **Open Anyway** ("This button is available for about an hour after you try to open the app").
3. Enter your login password and click **OK**. "The app is saved as an exception to your security settings, and you can open it in the future by double-clicking it, just as you can for any authorized app."

Apple's "Safely open apps on your Mac" article gives the same path from the alert: open System Settings > Privacy & Security, scroll down and click **Open Anyway**, then click **Open** on the warning prompt that reappears ([Safely open apps on your Mac](https://support.apple.com/en-us/102445)). Apple's "Open an app by overriding security settings" repeats: "Go to Security, then click Open. Click Open Anyway ... Enter your login password, then click OK" ([Apple Support mh40617](https://support.apple.com/guide/mac-help/open-an-app-by-overriding-security-settings-mh40617/mac)).

Since macOS Sequoia, Control-clicking and choosing Open is **no longer** a Gatekeeper override: Apple's developer news states "In macOS Sequoia, users will no longer be able to Control-click to override Gatekeeper when opening software that isn't signed correctly or notarized. They'll need to visit System Settings > Privacy & Security to review security information for software before allowing it to run" ([Apple Developer News, Aug 6 2024](https://developer.apple.com/news/?id=saqachfa)). Do not document the old right-click → Open trick as the primary path.

### Quarantine and the `xattr` fallback

- `com.apple.quarantine` is the extended attribute that marks downloads. Per Apple DTS: "if Safari downloads a zip archive, it quarantines that archive. User-level unarchiving tools preserve quarantine. ... if you double click the quarantined zip archive in the Finder, Archive Utility will unpack the archive and quarantine the resulting files. If you launch a quarantined app, the system invokes Gatekeeper." Unix tools like `curl`/`scp` do not quarantine downloads; `tar`/`unzip` from Terminal do not propagate quarantine to unarchived files ([Resolving Trusted Execution Problems](https://developer.apple.com/forums/thread/706442)).
- **DMG caveat:** a DMG downloaded from a browser is quarantined as a file. Apple's TN2206 Gatekeeper test procedure says to package the app in its shipped format (such as a disk image), download it (quarantining it), "Drag-install your app and launch it", and mentions keeping the downloaded `.dmg` around because it stays quarantined; launch the app from `/Applications`, not from inside the mounted DMG ([Technical Note TN2206: macOS Code Signing In Depth — Checking Gatekeeper Conformance](https://developer.apple.com/library/archive/technotes/tn2206/_index.html)). For Tranquility's unsigned DMG (`dmg.sign` is not enabled, so the DMG itself is not Developer ID signed), tell users to open the DMG, drag `Tranquility.app` to Applications, eject the DMG, then launch from Applications and approve it via **System Settings → Privacy & Security → Open Anyway**.
- **DMG vs ZIP caveat:** ZIP archives cannot carry a stapled notarization ticket (Apple DTS: "Zip archives don't support stapling"; also in [Resolving Gatekeeper Problems](https://developer.apple.com/forums/thread/706379)). That matters only if Tranquility later moves to Developer ID notarization (prefer a signed/stapleable DMG then). For ad-hoc builds neither format carries a ticket, so both require the same per-app Gatekeeper override. Finder/Archive Utility preserves quarantine through ZIP extraction, so do not assume the ZIP avoids the prompt; conversely a Terminal `unzip` does not propagate quarantine per Apple DTS, which is a reason release notes should give one explicit, consistent installation procedure rather than rely on unarchiver quirks.
- **Terminal fallback (use only for a trusted, verified download):** `xattr` can delete `com.apple.quarantine` recursively on the installed app. `man xattr` documents `-d` (delete attribute) and `-r` (recursive on directories); the command below is the exact supported tool usage, widely used when the "Open Anyway" button is absent or a quarantined ad-hoc app shows a blocking alert:

  ```bash
  # Optional: inspect current attributes
  xattr -l /Applications/Tranquility.app

  # Remove quarantine from the installed app bundle (add sudo only if permissions require it)
  xattr -dr com.apple.quarantine /Applications/Tranquility.app
  ```

  Run it on the app in `/Applications` (or wherever you installed it) **after** dragging it out of the DMG/unzipping, then launch normally. Note: Apple's user-facing docs recommend the System Settings override; clearing quarantine is a Terminal bypass that tells macOS not to run the download Gatekeeper check. Only recommend it for a build obtained from the project's trusted release source, after verifying the checksum/release, and never advise disabling Gatekeeper globally (`spctl --master-disable`) or clearing quarantine on an unexpected/malicious download. Apple DTS mentions `xattr` removal as a debugging method to avoid quarantine when testing ([Resolving Trusted Execution Problems](https://developer.apple.com/forums/thread/706442)).
- If a user builds from source locally on macOS arm64 (`pnpm install`, `pnpm build`, `pnpm --filter @tranquility/desktop dist:mac`), the locally produced `.app` is not quarantined and should launch without the downloaded-app prompt (locally built/unsigned code is the third distribution channel described by Apple DTS). This is a useful README alternative for developers without a signed release.

### Other ad-hoc caveats to document

- **Microphone/TCC/hardened runtime:** see section 1 and [electron-builder #9529](https://github.com/electron-userland/electron-builder/issues/9529). With `hardenedRuntime: false` the reporter confirmed camera/microphone worked under ad-hoc signing; still verify microphone + dictation and Accessibility/Input Monitoring flows on a clean macOS user/TCC state in Phase 0.
- **Electron APIs and updates:** Electron's docs state an unsigned or ad-hoc signed app may behave inconsistently for `safeStorage` (Keychain may re-prompt after updates because macOS cannot tell builds are "the same app"), `app.setLoginItemSettings()`, the `cookieEncryption` fuse, and `autoUpdater`/Squirrel.Mac (requires proper signing) ([Electron Code Signing docs](https://www.electronjs.org/docs/latest/tutorial/code-signing#macos-apis-that-require-code-signing)). This ad-hoc packaging is suitable for local/manual distribution, not Mac App Store, notarized distribution, or reliable auto-update.
- **No publish config:** current repo has no `publish`; keep CI artifact upload (`actions/upload-artifact`) rather than adding publishing secrets. If GitHub Releases are added later, use `--publish never` in packaging jobs and upload artifacts explicitly.

---

## 4. Recommended release-note / README wording (draft)

> **macOS (Apple Silicon) — ad-hoc signed build.** Tranquility's current macOS arm64 DMG/ZIP is ad-hoc signed and not notarized by Apple. On first launch after downloading, macOS Gatekeeper will block it. Open **System Settings → Privacy & Security**, scroll to Security, click **Open Anyway**, then confirm **Open** and enter your login password. (On macOS Sequoia and later, Control-click → Open no longer works.) If macOS instead reports the app as damaged or does not show Open Anyway, first verify you downloaded the official artifact; to remove the download quarantine flag from a trusted copy, run:
>
> ```bash
> xattr -dr com.apple.quarantine /Applications/Tranquility.app
> ```
>
> Then open Tranquility normally. Do not disable Gatekeeper globally. Because the app is ad-hoc signed, macOS may treat later rebuilds as a different app for Keychain/TCC permissions, and automatic updates are not supported.

Replace the current README section "Signing, notarization, and verification" (`README.md:61-76`) which assumes Developer ID credentials, `spctl --assess` success, and `xcrun stapler validate` success; document the ad-hoc config, verification commands that actually pass, expected `spctl` rejection, and the user Gatekeeper/quarantine instructions above.

## 5. Uncertainties / Phase 0 checks

1. **No full package run yet:** source-level analysis + tiny local ad-hoc signing experiment only. Phase 0 should run the CI job on `macos-latest`, confirm exact artifacts (`Tranquility-0.1.0-arm64.dmg`, `Tranquility-0.1.0-arm64-mac.zip`, blockmaps), then install on a fresh arm64 Mac with quarantine and record the exact Gatekeeper alert shown by the current macOS version.
2. **Microphone/TCC with ad-hoc:** upstream issue #9529 reports hardened-runtime-related capture failures fixed by `hardenedRuntime: false` or explicit audio-input entitlements; confirm `hardenedRuntime: false` with Tranquility's real microphone + Swift accessibility helper on clean permissions, and consider adding an `entitlements.mac.plist` test only if hardened runtime is later desired.
3. **`mac.binaries` duplicates:** existing entries overlap `walkAsync` discovery. Keeping them is safe per `@electron/osx-sign` behavior (it signs each listed path, with `--force`), but a Phase 0 build log should confirm no unexpected failure/duplicate-signing issue with the bundled Python symlink layout; remove them only if explicitly unnecessary. (The Python managed install layout may contain symlinks; `walkAsync` uses `fs.stat` and `isBinaryFile`, and `codesign --verify --deep --strict` is the authoritative check.)
4. **Workspace build prerequisite:** `dist:mac` alone does not build `shared`/`design-system`/`mcp-bridge` `dist` outputs; Phase 0 should either keep `pnpm build` before it in CI/README or update the root/desktop script if the team wants `dist:mac` to be one-command on a fresh clone.
5. **electron-builder version drift:** config was verified against installed 26.18.0. Future 26.x/27.x may change ad-hoc entitlement defaults or `notarize: true` behavior; pin/verify when upgrading. `mac.identity` is the correct key for 26.18.0 (not newer `mac.sign.identity` docs seen for v27).
6. **osx-sign timestamp flag:** `@electron/osx-sign@1.3.3` unconditionally appends `--timestamp` to `codesign` unless a timestamp option is supplied (`sign.js`), and Apple's `man codesign` warns that the timestamp server "may not support signatures made with identities not furnished by Apple" and that signing fails if the timestamp service refuses. My local macOS 27 ad-hoc test with the same `--sign - --force --timestamp` flags succeeded (exit 0, no timestamp recorded), so this did not block ad-hoc signing here; if a CI runner ever fails on timestamping, `mac.timestamp` is passed through as `--timestamp=<value>` (codesign documents the special value `none`) but that is an untested workaround for this repo.
