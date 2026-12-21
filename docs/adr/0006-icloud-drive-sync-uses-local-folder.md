# iCloud Drive sync uses the local iCloud Drive folder

Tranquility connects iCloud Drive for **Cloud Sync** by using the user's local macOS iCloud Drive folder (`~/Library/Mobile Documents/com~apple~CloudDocs`) as a folder sync destination rather than a dedicated iCloud account login. Apple does not expose a third-party iCloud Drive authorization flow, and Sign in with Apple authenticates identity only; storing data through CloudKit would require a separate native/container backend, Apple Developer entitlements, and a different remote layout and quota model. When the local iCloud Drive folder is unavailable, Tranquility guides the user to enable iCloud Drive in System Settings instead of presenting an account form.

## Considered Options

- **CloudKit direct sync with Sign in with Apple**: Rejected because it replaces the folder transport with a CloudKit backend and Apple Developer container/entitlements, changing storage limits, layout, and implementation scope; the folder transport already syncs with macOS-managed iCloud Drive.
- **In-app Apple ID or Sign in with Apple form**: Rejected because neither grants access to the user's iCloud Drive files; macOS owns the Apple Account session.

## Consequences

- The Mac must be signed in to iCloud with iCloud Drive enabled for the iCloud Drive option to connect.
- iCloud Drive reuses the same folder transport and snapshot/blob layout as Another Folder, and the **Cloud Summary** and Cloud Sync verification apply to both Google Drive and iCloud Drive.
