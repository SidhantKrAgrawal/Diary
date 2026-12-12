# Google Cloud setup

Life Archive needs one free Google Cloud project. It is only used to register the app with Google so it
can ask for permission to use your Drive. Nothing in it is billed: no Firestore, Firebase or servers.

You need to do this once. It takes about 15 minutes.

## 1. Create the project

1. Open <https://console.cloud.google.com/> and sign in with the Google account whose Drive will hold
   your archive.
2. Use the project picker at the top, choose **New project**, name it `Life Archive`, and create it.

## 2. Turn on the APIs

1. Go to **APIs & Services → Library**.
2. Search for **Google Drive API** and click **Enable**.
3. Search for **Google Photos Picker API** and click **Enable** (needed for "Import from Google Photos").

## 3. Set up Google sign-in (Google Auth Platform)

1. Go to **APIs & Services → OAuth consent screen**. This opens the **Google Auth Platform**.
2. Click **Get started** and fill in:
   - App name: `Life Archive`
   - User support email: your email
   - Audience: **External**
   - Contact email: your email
3. Under **Data Access**, click **Add or remove scopes** and add these, then Save:
   - `https://www.googleapis.com/auth/drive.file`: the diary's own files (always needed).
   - `https://www.googleapis.com/auth/drive.readonly`: read your existing photo folders for
     "Import photo folders". This is a restricted scope, which is fine while the app is in Testing with
     you as a test user. The app asks for it only when you open the importer.
   - `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`: "Import from Google Photos".
     If it isn't in the list, paste it into "Manually add scopes".
4. Under **Audience**:
   - While you're testing, leave it in **Testing** and add your Gmail address under **Test users**.
     In Testing mode Google signs you out every 7 days.
   - **Publish app** stays greyed out until the Branding page has a homepage link and a privacy policy
     link. We'll add those when the website goes live. Until then, Testing mode is fine.

## 4. Create the sign-in client IDs

Go to **Google Auth Platform → Clients → Create client** and make these:

| Client type | Settings | Used for |
| --- | --- | --- |
| **Web application** | Authorised JavaScript origins: `http://localhost:8081` and later your website, for example `https://lifearchive.example.com` | The web app, and identifying the app on phones |
| **iOS** | Bundle ID: `com.lifearchive.app` | iPhone app |
| **Android** | Package name: `com.lifearchive.app`, SHA-1: from `npx eas-cli@latest credentials` (Android → your build profile) | Android app |

You can create the iOS and Android clients later, when we build the phone apps.

## 5. Put the IDs into the app

Copy `.env.example` to `.env` and fill in:

```
EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=<Web client ID>
EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=<iOS client ID>
GOOGLE_IOS_URL_SCHEME=<iOS client's "iOS URL scheme", like com.googleusercontent.apps.123-abc>
```

These IDs are not secrets: they identify the app, and Google only allows sign-in from the origins and
apps you listed above. Still, `.env` is kept out of git.

## What the app can see

With `drive.file`, Life Archive can only see files and folders it created itself (the `Life Archive`
folder and everything in it). It cannot read anything else in your Drive.
