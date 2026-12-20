# PlantPatrol

**AI-powered plant identification and care tracking, built as a mobile-first PWA and packaged for Android and iOS with Capacitor.**

Take a photo of a plant and PlantPatrol identifies it with Google Gemini, assesses its health, and builds a care schedule. From there it tracks watering, fertilising and pruning, reminds you when something is due, and keeps a photo log so you can see how each plant grows over time.

## Features

- **Photo identification.** Snap or upload a photo; Gemini returns the species, common name, confidence score, indoor/outdoor placement and a health assessment. Non-plant photos are detected and rejected with a friendly message.
- **"Not this plant?" correction.** If the AI gets it wrong, enter the right name and the care plan is regenerated for that plant.
- **Care schedules and reminders.** Watering frequency plus seasonal fertilising and pruning windows, with local notifications at a time of day you choose (native notifications on Android/iOS, the Notification API on the web).
- **Watering calendar.** Plants grouped into Overdue, Today, Tomorrow and Upcoming, with one-tap "Water" actions.
- **Growth tracking.** Add new photos over time; Gemini compares them with earlier ones and records whether growth was detected, with a before/after compare view.
- **Garden filters.** Filter your garden by indoor or outdoor plants.
- **Accounts and cloud sync.** Google or email sign-in with Firebase Auth; plants sync in real time across devices through Firestore.
- **Native feel.** Splash screen, status bar styling, haptics and Android back-button handling through Capacitor plugins.

## Tech stack

| Area | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite 6 |
| Styling and motion | Tailwind CSS 4, Motion (Framer Motion) |
| Auth and data | Firebase Auth, Cloud Firestore |
| AI | Google Gemini (`gemini-flash-latest`) via the REST API |
| Backend | Vercel Serverless Functions (`api/`) acting as a Gemini proxy |
| Mobile | Capacitor 8 (Android and iOS) |
| Testing | Vitest, Testing Library, jsdom |

## Architecture

```
┌──────────────────────────┐      HTTPS       ┌───────────────────────────┐      ┌────────────┐
│  React PWA / Capacitor   │ ───────────────► │  Vercel functions (api/)  │ ───► │   Gemini   │
│  (src/)                  │  /api/identify   │  identify · reanalyze ·   │      │    API     │
│                          │  /api/reanalyze  │  growth                   │      └────────────┘
│                          │  /api/growth     └───────────────────────────┘
│                          │
│                          │  onSnapshot / setDoc   ┌──────────────────────────────┐
│                          │ ─────────────────────► │ Firestore                    │
│                          │                        │ users/{uid}/plants/{plantId} │
└──────────────────────────┘                        └──────────────────────────────┘
```

- **The Gemini API key never reaches the browser.** The client calls small serverless functions that hold the key and call Gemini, with retry and backoff on 429/503 responses.
- **Only signed-in users can spend the Gemini quota.** Each function verifies the caller's Firebase ID token (sent as `Authorization: Bearer <token>`) against Google's public keys before calling Gemini, and returns 401 otherwise.
- **Each user can only touch their own data.** `firestore.rules` allows reads and writes under `users/{uid}/plants` only when `uid` matches the signed-in user, and denies everything else.
- **Firestore is the source of truth.** Plants live at `users/{uid}/plants/{plantId}` and are kept in sync with a real-time listener. Photos are compressed and stored as base64 in the plant document, which keeps the project on Firebase's free tier without Cloud Storage.
- **Pure logic is kept out of components.** Scheduling and grouping (`src/utils/`) are framework-free and unit-tested on their own.

```
api/            Vercel serverless functions (Gemini proxy)
src/
  components/   UI components (BottomNav, CalendarView, SettingsView, Onboarding)
  contexts/     AuthContext (Firebase Auth state)
  services/     Gemini client, Firestore sync, notifications, Firebase setup
  utils/        Pure date and scheduling helpers
android/ ios/   Capacitor native projects
public/         PWA manifest, service worker, privacy policy and terms
```

## Getting started

### Prerequisites

- Node.js 20 or later
- A Firebase project with Authentication (Google and Email/Password) and Cloud Firestore enabled
- A Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey)
- The Vercel CLI (`npm i -g vercel`) to run the API functions locally

### Setup

```bash
git clone https://github.com/ashar87/plant-patrol.git
cd plant-patrol
npm install
cp .env.example .env
```

Fill in `.env` with your Firebase web app config (`VITE_FIREBASE_*`) and your `GEMINI_API_KEY`.

### Run locally

The frontend and the API run as two processes. Vite proxies `/api/*` to port 3001.

```bash
# Terminal 1: API functions
npx vercel dev --listen 3001

# Terminal 2: frontend
npm run dev        # http://localhost:3000
```

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the Vite dev server on port 3000 |
| `npm run build` | Production build into `dist/` |
| `npm run lint` | Type-check with `tsc --noEmit` |
| `npm test` | Run the Vitest suite once |
| `npm run test:rules` | Run the Firestore security rules tests against the emulator (needs Java 21+) |
| `npm run test:watch` | Run tests in watch mode |

## Deployment

**Web and API (Vercel).** Import the repo into Vercel, then set `GEMINI_API_KEY` and the `VITE_FIREBASE_*` variables in the project settings. The functions read `FIREBASE_PROJECT_ID` (falling back to `VITE_FIREBASE_PROJECT_ID`) to check ID tokens. `vercel.json` builds the Vite app and deploys everything in `api/` as functions.

**Firestore rules.** Deploy the rules in `firestore.rules` with `npx firebase deploy --only firestore:rules --project <your-project-id>`.

**Android.** Build the web app, sync it into the native project, and build a release bundle:

```bash
npm run build
npx cap sync android
cd android && ./gradlew bundleRelease
```

Release signing values are read from Gradle properties or environment variables, never from the repo. Put these in `~/.gradle/gradle.properties` (or export them):

```properties
RELEASE_STORE_FILE=/absolute/path/to/release.keystore
RELEASE_KEY_ALIAS=your-alias
RELEASE_STORE_PASSWORD=...
RELEASE_KEY_PASSWORD=...
```

If they are not set, the release build is produced unsigned.

**iOS.** Run `npx cap sync ios` and open `ios/App` in Xcode.

## Testing

The test suite covers the Gemini client (including retries, non-plant detection and the auth header), API token checks (`tests/api-auth.test.ts`), Firestore sync, Firebase auth flows, the calendar and scheduling utilities, and the main UI components.

```bash
npm test
```

The Firebase auth tests expect the `VITE_FIREBASE_*` variables to be set.

The Firestore rules tests run separately because they need the Firestore emulator, which the script starts and stops for you:

```bash
npm run test:rules
```
