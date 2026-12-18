# sherpa-mobile-authentication

Mobile demo app for Android and iOS that logs in to an OpenID Connect IdP (Keycloak) with the Authorization Code flow and PKCE, using the system browser. It shows the tokens it gets and keeps them in the device's secure storage. Built with Expo and React Native in TypeScript, on [react-native-app-auth](https://github.com/FormidableLabs/react-native-app-auth). Its Expo name is `oidc-demoapp-expo` and its app id is `com.identicum.demo.mobile`.

| Login | Home | Account menu | Configuration |
|---|---|---|---|
| ![Login](screenshots/android/Login.png) | ![Home](screenshots/android/Home.png) | ![Account menu](screenshots/android/Account.png) | ![Configuration](screenshots/android/Configuration.png) |

## What it does

- **Login**: opens the IdP's login page in the system browser and gets the access, refresh and ID tokens. With the default scopes the refresh token is an offline token (`offline_access`).
- **Home**: shows the three tokens and when the access and refresh tokens expire. Each token can be copied or opened in jwt.io.
- **Account menu** (icon at the top right of Home):
  - **Account**: opens the account page URL, by default Keycloak's account console.
  - **Logs**: the app's own log.
  - **Logout**: revokes the refresh token (the IdP's logout doesn't end an offline session), calls the IdP's logout (end session endpoint) with the ID token, and clears the tokens on the device. The tokens are cleared even if the IdP calls fail.
  - **Delete Account**: opens the delete account URL, by default Keycloak's `delete_account` action.
- **Configuration** (gear icon on the Login screen): the IdP settings, changed in the app without a new build. See [Configuration](#configuration).
- **Logs** (list icon on the Login screen, or the account menu): everything the app writes to its console, including third-party libraries, kept on the device (last 1000 entries). It can be copied or cleared.

Session handling:

- The tokens are kept in the keychain (Android Keystore with AES-GCM), readable only on this device while it's unlocked, and protected by biometrics or the device passcode. Their expiry times are kept in the app's storage.
- When the app starts or comes back to the foreground and the access token has expired, it refreshes the tokens. If the refresh token has expired too (by the `refresh_expires_in` Keycloak sends), or the refresh fails, it clears them and shows "Session Expired".

## IdP configuration

Create a public OIDC client in the realm. In Keycloak:

- **Client ID**: `oidc_demoapp_expo` (the default), or any other set in the app's configuration.
- **Client authentication**: off (public client). **Standard flow**: on.
- **PKCE**: method `S256`.
- **Valid redirect URIs** and **Valid post logout redirect URIs**: `com.identicum.demo.mobile.auth:/callback`.
- **Client scopes**: `offline_access` as an optional scope (the app requests it by default), and users with the `offline_access` role (in the realm's default roles). The refresh token then lasts the realm's *Offline Session Idle*.
- **Delete Account** (optional): enable the realm's *Delete Account* required action and give users the `account` client's `delete-account` role.

The redirect URI is fixed in the app. Changing it means changing `src/configService.ts`, `src/screens/HomeScreen.tsx` and the Android project (`appAuthRedirectScheme` in `android/app/build.gradle`, and the intent filter in `AndroidManifest.xml`).

## Configuration

The defaults are in `src/configService.ts` (`defaultConfig`). They point to Identicum's demo IdP:

| Setting | Default |
|---|---|
| Issuer | `https://idp.demo.idsherpa.com/realms/demo` |
| Client ID | `oidc_demoapp_expo` |
| Scopes | `openid`, `profile`, `email`, `offline_access` |
| Additional parameters | none (`sherpa_device_id` is added at login, see below) |
| Account page URL | `https://idp.demo.idsherpa.com/realms/demo/account/` |
| Delete account URL | the realm's authorization endpoint with `kc_action=delete_account` |

Every setting can be changed in the app's **Configuration** screen and is saved on the device:

- **Additional parameters**: a JSON object of extra parameters sent with the authorization request.
- **Delete account URL**: can use the placeholders `{ISSUER}`, `{CLIENT_ID}` and `{REDIRECT_URI}`.
- **`sherpa_device_id`**: every authorization request carries this additional parameter with the device's unique id, so the IdP can tell devices apart. A `sherpa_device_id` set in the additional parameters takes precedence.
- **Reset to Default** restores the defaults, with `sherpa_device_id` filled in.

Settings that can't be changed in the app: `redirectUrl` and `usePKCE: true`, set in `getAuthConfig` in `src/configService.ts`. To test against an IdP over plain HTTP, add `dangerouslyAllowInsecureHttpRequests: true` there (Android only, for testing only).

## Development

### Prerequisites

- Android Studio and/or Xcode
- Node.js 22, pnpm and npx
- For Android:

  ```bash
  export ANDROID_HOME=~/Library/Android/sdk
  export PATH=$PATH:$ANDROID_HOME/tools:$ANDROID_HOME/tools/bin:$ANDROID_HOME/platform-tools
  ```

### Run

```bash
pnpm install

# Android (emulator or connected device)
pnpm android            # same as: npx expo run:android

# iOS (simulator; add --device for a physical device)
pnpm ios                # same as: npx expo run:ios

# Expo development server only
pnpm start
```

Type check: `npx tsc --noEmit`. Code conventions are in [AGENTS.md](AGENTS.md).

## Build and publishing

The [React Native CI/CD](.github/workflows/react-native-cicd.yml) workflow runs on every push to `main`, except pushes that only change Markdown files, `LICENSE` or `docs/`:

1. Type check, then bump the patch version from the latest `vX.Y.Z` tag, commit it to `main` (`chore: bump version to X.Y.Z`) and push the new tag. The version is written to `app.json` and to the native projects, which is where the builds read it from: `versionName` in `android/app/build.gradle`, and `CFBundleShortVersionString` in `ios/oidcdemoappexpo/Info.plist` plus `MARKETING_VERSION` in the Xcode project. The build numbers (`versionCode`, `CFBundleVersion`) are kept by EAS and raised on every build (`appVersionSource: remote` in `eas.json`).
2. Build the production Android App Bundle and iOS archive from that tag with EAS (local build on the runner).
3. Submit them to the Play Store (internal track) and to App Store Connect, and keep the builds as workflow artifacts for 7 days.

It can also be run by hand (*Run workflow*): that builds without bumping the version or submitting to the stores.

The Expo project is `@identicum/oidc-demoapp-expo`, in the `identicum` Expo organization (`owner` in `app.json`). EAS keeps the signing credentials there (Android keystore, iOS distribution certificate and provisioning profile, App Store Connect API key) and the build numbers. Manage them with `npx eas-cli@latest credentials`; ask an owner of the organization for access.

Repository secrets it needs:

| Secret | What it is |
|---|---|
| `EXPO_ACCESS_TOKEN` | Expo access token with access to the project, preferably a robot user's token from the `identicum` organization |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Google service account key for the Play Store, base64-encoded |
| `EXPO_APPLE_ID`, `EXPO_APPLE_PASSWORD`, `EXPO_TEAM_ID` | Apple account and team for App Store Connect |

`ios/oidcdemoappexpo/Info.plist` declares `ITSAppUsesNonExemptEncryption` as `false`: the app only uses the encryption built into iOS (HTTPS and the keychain), so App Store Connect doesn't ask the export compliance question for each build.

The submit settings are in `eas.json` (Play Store track, App Store Connect app id). To submit by hand, see [Expo's submit docs](https://docs.expo.dev/submit/introduction/).

### Play Store service account

`terraform/` creates the Google Cloud service account that submits to the Play Store (`play-store-service-account`) and writes its key to `google-service-account.json`. Set `google_project` and `google_region` in `terraform/terraform.tfvars`, then run `terraform init` and `terraform apply` in `terraform/`. The service account then needs access to the app in the Play Console. Keep the key out of Git (`google-service-account.json` and `terraform.tfvars` are in `.gitignore`): base64-encode it into the `GOOGLE_SERVICE_ACCOUNT_JSON` secret.
