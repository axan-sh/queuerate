# Queuerate for Android

The dashboard as an app that works on its own: it logs in to Google, syncs, and keeps all data on the phone. No computer is needed.

- Android 8 or newer, with Google Play services and an up-to-date "Android System WebView"
- Has the same features as the computer version, except "Open on Phone" and automatic backup files
- Checks for new videos about every 4 hours, also while it is closed. Android decides the exact time, and waits if there is no connection or the battery is low
- The phone and the computer version don't sync with each other. To move your data, download a backup in the Settings of one and restore it in the other

## Set up the project (once)

Whoever builds the app registers it with Google. The people who use it only log in.

### 1. Create the signing key

```bash
./android/make-signing-key.sh
```

It prints the package name and the SHA-1 fingerprint you need next. Keep a copy of `android/signing` in a safe place: without this key you can't publish updates. The folder is ignored by git; never publish it.

### 2. Register the app with Google

In the [Google Cloud Console](https://console.cloud.google.com/), in the same project as the computer version:

1. Open **APIs & Services → Credentials → Create Credentials → OAuth client ID**
2. Choose **Android**, and enter the package name and the SHA-1 fingerprint
3. Under **Google Auth Platform → Audience**, add everyone who will use the app as a test user

There is nothing to copy into the app. Google recognizes it by its package name and signature.

### 3. Give GitHub the key

GitHub builds the app. In your repository, open **Settings → Secrets and variables → Actions**, and add two repository secrets:

| Name | Content of the file |
|---|---|
| `QUEUERATE_KEY_BASE64` | `android/signing/queuerate.p12.base64` |
| `QUEUERATE_KEY_PASSWORD` | `android/signing/password.txt` |

### 4. Publish a version

```bash
git tag android-v1.0.0
git push origin android-v1.0.0
```

After the tests pass, `queuerate.apk` appears on the releases page. Open it on the phone to install it; Android asks to allow installing apps from the browser.

For the next version, raise `versionCode` and `versionName` in `app/build.gradle` first.

## Limits while the Google project is in "Testing"

- Only test users can log in, up to 100
- Google may ask them to log in again after 7 days
- Google shows a warning that the app isn't verified

Publishing to everyone needs [Google's verification](https://support.google.com/cloud/answer/13463073). All users share the project's daily YouTube limit of 10,000 units. A sync usually takes far less than 100 units, because new videos are found in public RSS feeds.

## Privacy

- The data stays in a database on the phone. Android includes it in the phone's own backup, if that is turned on
- The app stores no Google tokens. It gets them from Google Play services when it needs them
- It only connects to Google and YouTube, and has no ads or tracking

## How it works

| Part | Where |
|---|---|
| Pages, shared with the computer version | `frontend/src` |
| Database, sync and answers to the pages' requests | `frontend/src/android` |
| Android side: storage, connections, Google login, automatic sync | `android/app/src/main/java` |

Build it yourself with Node, JDK 21, the Android SDK and Gradle 9.6:

```bash
cd frontend && npm ci && npm test && npm run build:android
```

```bash
cd android && gradle assembleDebug
```

You can also open the `android` folder in Android Studio. A version built this way is signed with a key of your computer, so the Google login only works if you register that key as well.
