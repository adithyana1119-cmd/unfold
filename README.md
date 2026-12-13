# Unfold: putting it online

Vercel hosts the site and runs the AI on its server (so your Gemini key stays secret).
Firebase handles "Sign in with Google" and saves each student's progress.
Everything here is free to start. About 30 minutes.

## What's in this folder

| File | What it does |
|---|---|
| `public/index.html` | The whole Unfold site |
| `public/online.js` | Connects the site to Gemini, Firebase sign-in, speech and downloads |
| `public/privacy.html` | Privacy policy page |
| `api/ai.js` | Server function that calls Gemini with your secret key |
| `api/config.js` | Sends your (public) Firebase settings to the browser |
| `firestore.rules` | Security rules: each student can only see their own data |
| `vercel.json` | Vercel settings |
| `build.py` | Only needed if you change the Claude version and want to copy it in again |

## 1. Get a Gemini API key
1. Go to **aistudio.google.com** and sign in with Google.
2. Click **Get API key → Create API key**. Copy it and keep it private. Never put it in a file on GitHub.

## 2. Set up Firebase
1. Go to **console.firebase.google.com → Create a project**. Name it `unfold`. You can turn Google Analytics off.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable**. Pick your email as the support email. Save.
3. **Build → Firestore Database → Create database**. Choose location **asia-south1 (Mumbai)** and **production mode**.
4. In Firestore, open the **Rules** tab, delete what's there, paste everything from `firestore.rules`, and click **Publish**.
5. Click the gear icon → **Project settings → Your apps → Web (`</>`)**. Name it `Unfold`, don't tick Hosting, click **Register app**.
   You'll see a `firebaseConfig`. Keep this tab open: you need `apiKey`, `authDomain`, `projectId` and `appId`.

## 3. Put the code on GitHub
1. On **github.com → New repository**, name it `unfold`, keep it Private, create it.
2. Click **uploading an existing file**, then drag in **everything inside this folder** (the `api` and `public` folders and the other files). Commit.

## 4. Deploy on Vercel
1. Go to **vercel.com**, sign in with GitHub, **Add New → Project**, and import `unfold`.
2. Framework preset: **Other**. Leave build settings as they are.
3. Open **Environment Variables** and add:

| Name | Value |
|---|---|
| `GEMINI_API_KEY` | your key from step 1 |
| `FIREBASE_API_KEY` | `apiKey` from Firebase |
| `FIREBASE_AUTH_DOMAIN` | `authDomain` (looks like `unfold-xxxx.firebaseapp.com`) |
| `FIREBASE_PROJECT_ID` | `projectId` |
| `FIREBASE_APP_ID` | `appId` |
| `CONTACT_EMAIL` | the email students can write to about their data |

4. Click **Deploy**. You'll get a link like `unfold-xxxx.vercel.app`.

## 5. Let Firebase trust your Vercel link
Firebase → **Authentication → Settings → Authorized domains → Add domain** → paste `unfold-xxxx.vercel.app` (no `https://`).
Do this again later if you add your own domain.

## 6. Check it works
- Open the link, go to **Solve**, type a question → you should get steps.
- Click **Sign in** (top right), tick the box, sign in with Google → your name appears top right.
- Make a profile, refresh the page on your phone while signed in → the same dashboard should appear.
- Click your name → **Delete my account and data** works (try it with a spare Google account).

## If something goes wrong
- **"The AI isn't reachable"** → Vercel → your project → **Logs**. Usually the key is missing or mistyped. After changing any environment variable, click **Redeploy**.
- **Model not found** → add `GEMINI_MODEL` in Vercel with a current model name from the Gemini docs (for example a "Flash" model), then Redeploy.
- **Sign-in popup closes with an error** → you skipped step 5.
- **"Too many requests"** → the free Gemini limits were hit. They reset daily.

## Later
- Updates: change files on GitHub and Vercel redeploys by itself.
- Own domain: Vercel → Settings → Domains (then add it in Firebase step 5 too).
- Premium/payments: Razorpay, when you're ready.
- AI answers on the Gemini free tier may be used by Google to improve its products. That's stated in the privacy policy. Moving to the paid tier changes that.
