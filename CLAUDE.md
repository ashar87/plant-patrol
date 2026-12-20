# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Keep this file up to date.** Any code change that affects architecture, data flow, service behaviour, or component APIs must be reflected here before committing.

## Commands

```bash
npm run dev        # Start dev server at http://localhost:3000
npm run build      # Production build (outputs to dist/)
npm run lint       # TypeScript type-check only (tsc --noEmit), no ESLint configured
npm test           # Run all tests once (Vitest)
npm run test:rules # Firestore rules tests; starts the Firestore emulator (Java 21+, firebase-tools 15)
npm run test:watch # Run tests in watch mode
npm run check:private      # Scan HEAD's history + working tree for private details
npm run check:private:all  # Same, across every local branch and tag

# Run a single test file
npx vitest run src/utils/calendarUtils.test.ts
```

## Environment Setup

Copy `.env.example` to `.env` and populate all `VITE_FIREBASE_*` vars plus `GEMINI_API_KEY` (server-side, read by the `api/` functions). The `api/` functions verify Firebase ID tokens against `FIREBASE_PROJECT_ID`, falling back to `VITE_FIREBASE_PROJECT_ID`; with neither set they fail closed with 500. Firebase will silently skip initialization if `VITE_FIREBASE_API_KEY` is missing, leaving `auth`, `db`, and `storage` as `null` — the app will show the Onboarding screen but all auth actions will throw.

**Android release signing:** `android/app/build.gradle` reads `RELEASE_STORE_FILE`, `RELEASE_KEY_ALIAS`, `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_PASSWORD` from Gradle properties (e.g. `~/.gradle/gradle.properties`) or env vars. Never commit them or the keystore; without them the release build is unsigned.

## Public-repo privacy guard

The GitHub repo is **public**. `scripts/check-private.js` scans commit messages, author/committer emails, every added line and file paths for API keys, signing passwords, phone numbers, IPs, non-noreply emails, forbidden files (`.env`, keystores, logs, DBs) and the personal terms listed in the gitignored `config/private-terms.txt` (template: `config/private-terms.example.txt`). The report names the rule, never the value. `.githooks/pre-push` runs it on what is being pushed; `npm install` turns it on via the `prepare` script (`git config core.hooksPath .githooks`). Never bypass it with `--no-verify`. Commits must use the GitHub noreply email, never a personal address.

## Project Overview

PlantPatrol is an AI-powered plant identification and care management app. Users photograph a plant, Gemini identifies it and generates a care schedule, and the app tracks watering/health history with push notifications. Built as a mobile-first PWA with Capacitor for native iOS/Android packaging.

**App ID:** `com.plantpatrol26.app` | **Tech stack:** React 19 + Vite 6 + Firebase 12 + Tailwind 4 + Gemini AI

---

## Architecture

### Auth Gate

`AuthProvider` (`src/contexts/AuthContext.tsx`) wraps the entire app. It exposes `currentUser`, `loading`, and four auth methods (`signInWithGoogle`, `loginWithEmail`, `registerWithEmail`, `logout`). The provider renders **nothing** while Firebase resolves auth state (`{!loading && children}`). If `auth` is `null` (Firebase unconfigured), `loading` is set to `false` immediately and the auth listener is skipped. Once resolved, `AppContent` shows either `<Onboarding />` (unauthenticated) or the main app.

### Demo Mode (`src/services/demoMode.ts`)

"Try the Demo" on the landing screen (or any URL with `?demo`) opens a sample garden without an account. `AuthContext` exposes `isDemo` (true only while no user is signed in) and `startDemo()`; `logout()` in the demo just leaves it and strips `?demo` from the URL. `App` remounts `AppContent` per session (`key` = `'demo'` or the uid), so demo state never carries into a real account.

In the demo, `AppContent` swaps `cloudSync` for `createDemoStore()` (in-memory, same function signatures, seeded by `buildDemoGarden(now)` with dates relative to now so every calendar group is filled) and `geminiService` for `createDemoAi()` (canned results after a short delay). User id is `DEMO_USER_ID`. Nothing is written to Firestore, no `api/` call is made (so no sign-in or Gemini quota is needed), notifications are not scheduled and reminder settings in localStorage are left alone. Settings shows "Exit Demo" and hides account deletion. Sample images are original SVG illustrations in `public/demo/`, not photos. No Firebase console change is needed.

### State & Data Flow

All plant state lives in `AppContent` (`src/App.tsx`). The app uses a single-page architecture with a `view` state machine rather than a router:

```
'dashboard' | 'add' | 'analyzing' | 'result' | 'detail'
```

Tab switching (`'garden' | 'calendar' | 'settings'`) only applies when `view === 'dashboard'`.

**Key state variables in AppContent:**

| Variable | Type | Purpose |
|---|---|---|
| `plants` | `Plant[]` | Live-synced from Firestore |
| `view` | string | Current screen |
| `activeTab` | `Tab` | garden / calendar / settings |
| `locationFilter` | string | all / indoor / outdoor filter for garden grid |
| `currentImage` | string | base64 of the uploaded photo |
| `analysisResult` | `IdentificationResult` | Gemini output for the current upload |
| `selectedPlant` | `Plant` | Plant shown in the detail view |
| `growthLog` | `GrowthMilestone[]` | Growth photos of the selected plant, live from its `growth` subcollection via `subscribeToGrowthLog` |
| `uploadError` | `UploadError \| null` | `{ kind: 'not_a_plant' }` or `{ kind: 'api_error'; message }` — shown in-place inside the 'analyzing' view instead of navigating away |
| `manualOverride` | `{ commonName, species } \| null` | User-corrected name after "Not X?" panel |
| `isReanalyzing` | boolean | Gemini reanalysis in progress |
| `reanalyzedName` | string | Triggers "Updated Analysis" label + toast |
| `showReanalyzedToast` | boolean | Controls the success toast pill |
| `notificationsEnabled` | boolean | Persisted in localStorage (`plant-patrol-notifications`, falls back to legacy `smart-gardener-*` keys) |
| `compareMode` | boolean | Single vs before/after growth photo |

**View transitions:**

```
dashboard ──(FAB click)──► add ──(upload)──► analyzing ──(isPlant=true)──► result ──(confirm)──► dashboard
                                                  │                           │
                                         (isPlant=false)              (discard)
                                         (api error)                       │
                                              │                         dashboard
                                    [error card in-place]
                                    (retry → add | back → dashboard)
```

**Firestore rules (`firestore.rules`, wired up in `firebase.json`, same as the rules live in the console):** a signed-in user may read/write only `users/{their uid}/plants/**`, which includes the `growth` subcollection under each plant. Everything else (including the `users/{uid}` parent doc) is denied by default. Deploy with `npx firebase deploy --only firestore:rules`.

Plants are stored in Firestore at `users/{uid}/plants/{plantId}` and kept in sync via `subscribeToPlants` (a Firestore `onSnapshot` listener set up in a `useEffect`). All mutations go through `syncPlantToCloud`, which has a 10-second timeout to surface Firestore misconfiguration.

**Image storage:** `uploadPlantImage` in `cloudSync.ts` is intentionally a no-op — it returns the compressed base64 string directly. Images are stored as base64 inside Firestore documents. Firebase Storage was bypassed due to free-tier regional constraints. The plant's main photo stays on the plant document; each growth photo is its own document at `users/{uid}/plants/{plantId}/growth/{milestoneId}`, so the number of growth photos is not limited by Firestore's 1 MiB document cap.

**Legacy growth photos:** older plant documents hold growth photos in a `growthLog` array. `subscribeToPlants` spots these and calls `migrateLegacyGrowthLog`, which copies each photo into the subcollection and deletes the array in one atomic batch (idempotent: photo ids are kept). `syncPlantToCloud` writes with `mergeFields` and never writes `growthLog`, so a save that races the migration cannot drop photos.

### AI Services (`src/services/geminiService.ts` + `api/`)

The Gemini API key lives **server-side only**. The client calls a backend proxy; the proxy calls Gemini. This keeps the key out of the browser bundle.

**Client (`src/services/geminiService.ts`)** — thin HTTP wrapper. Calls `/api/identify`, `/api/reanalyze`, `/api/growth` via `fetch`, sending `Authorization: Bearer <Firebase ID token>` from `auth.currentUser.getIdToken()`. Throws "Please sign in…" without calling the API if no user is signed in. `VITE_API_BASE_URL` prefixes the base (empty in dev — Vite proxy handles routing; set to the Vercel deployment URL in production).

**Server (`api/`)** — Vercel Serverless Functions. Each function calls the Gemini REST API directly via `fetch` (no SDK). **Each function must be fully self-contained** — Vercel's bundler does not resolve local relative imports at runtime; `import type` (erased at compile time) is the only safe cross-file reference.
**Auth:** `identify`, `reanalyze` and `growth` each start with an inlined `requireUser()` block (duplicated on purpose, see above) that verifies the Bearer token with `jose` against Google's securetoken JWKS: RS256, issuer `https://securetoken.google.com/<projectId>`, audience `<projectId>`, non-empty `sub`. Missing/invalid token → 401 before Gemini is called. Order is 405 (method) → auth → 400 (body). If you change the block, change it in all three files. `api/health.ts` stays public (returns only ok/hasGeminiKey/timestamp/nodeVersion). Never put tests in `api/` — Vercel deploys every file there as a function; API tests live in `tests/`.
- `api/identify.ts` — POSTs image to Gemini, returns `IdentificationResult`. Retries up to 3× on 503/429 with 1500ms × attempt backoff.
- `api/reanalyze.ts` — Re-runs analysis with a user-confirmed plant name; forces `commonName`/`species` onto the result.
- `api/growth.ts` — Compares up to 3 past images against the current photo to detect growth. `App.tsx` picks them with `selectPastGrowthImages` (the plant's original photo plus its growth photos, newest 3, oldest first).

**Model:** Always use `gemini-flash-latest`. Do not hardcode a specific version — the `-latest` alias always resolves to the current stable Flash model.

**`GEMINI_API_KEY`** must be set as an environment variable in the Vercel dashboard.

**Local dev proxy** — `vite.config.ts` proxies `/api/*` → `http://localhost:3001`. Run `npx vercel dev` on port 3001 alongside `npm run dev` for a fully local setup.

**Retry / error behaviour:**
- 503/429/quota errors → retry up to 3× with 1500ms × attempt backoff (`identify.ts` only)
- All other errors → throw immediately, no retry
- `isPlant: false` in the response → `App.tsx` shows an error card, never transitions to `'result'`

### Notification Service (`src/services/notificationService.ts`)

Platform-aware via `Capacitor.isNativePlatform()`:
- **Native (iOS/Android):** Uses `@capacitor/local-notifications` with a computed integer ID (sum of first + last char codes of `plantId`).
- **Web fallback:** Uses the `Notification` API with `setTimeout`. Notifications only fire if the app tab remains open.

Scheduling is fire-and-forget with no persistence. Cancels any existing notification before rescheduling. Exported: `requestNotificationPermission`, `scheduleWateringNotification`, `cancelWateringNotification`.

### Cloud Sync (`src/services/cloudSync.ts`)

Firestore paths: `users/{userId}/plants/{plantId}` and `users/{userId}/plants/{plantId}/growth/{milestoneId}`. Security rules are in `firestore.rules` (owner-only access to `users/{uid}/plants/**`, matching the live rules).

| Function | Behaviour |
|---|---|
| `uploadPlantImage(...)` | No-op — returns base64 directly; Firebase Storage not used |
| `syncPlantToCloud(userId, plant)` | `setDoc` with `mergeFields` (all fields except `growthLog`; undefined fields dropped) and a 10-second timeout |
| `addGrowthMilestone(userId, plantId, milestone)` | Writes one growth photo document; 10-second timeout |
| `subscribeToGrowthLog(userId, plantId, callback)` | `onSnapshot` on the growth subcollection, newest first; returns unsubscribe fn |
| `migrateLegacyGrowthLog(userId, plantId, legacyLog)` | Batch: copy embedded photos to the subcollection + delete `growthLog` field |
| `deletePlantFromCloud(userId, plantId)` | Deletes the plant's growth photo documents, then the plant document |
| `subscribeToPlants(userId, callback)` | `onSnapshot` listener; migrates legacy `growthLog` arrays; delivers plants with `growthLog: []`; sorts by `addedAt` descending; returns unsubscribe fn |

### Calendar Utilities (`src/utils/calendarUtils.ts`)

Pure, framework-free functions — unit-tested independently of React:

- `getDaysUntilWatering(nextWateredTimestamp, now?)` → whole calendar days (negative = overdue)
- `getWateringGroup(daysUntil)` → `'overdue' | 'today' | 'tomorrow' | 'upcoming'`
- `groupPlantsByWateringSchedule(plants, now?)` → Record of the 4 groups, sorted within each
- `filterPlantsByLocation(plants, filter)` → filters by `plant.location`; plants with `undefined` location are excluded from `'indoor'` / `'outdoor'` filters

`src/utils/growthUtils.ts`: `selectPastGrowthImages(plantImage, growthLog, max = 3)` → earlier photos to send to `/api/growth`, oldest first, with the original plant photo counted as the oldest.

---

## Components

### `BottomNav` (`src/components/BottomNav.tsx`)

Props: `{ activeTab: Tab; onTabChange: (tab: Tab) => void }`

Fixed bottom navigation with 3 tabs (Garden / Calendar / Settings). Active tab gets moss colour and a top indicator bar. Includes `aria-selected` and `aria-label` for accessibility.

### `CalendarView` (`src/components/CalendarView.tsx`)

Props: `{ plants: Plant[]; onWaterPlant: (plantId: string) => void; onPlantClick: (plant: Plant) => void }`

Groups plants by watering urgency using `groupPlantsByWateringSchedule()`. Renders 4 sections (overdue / today / tomorrow / upcoming) — only non-empty sections shown. Water button uses `stopPropagation` to avoid triggering `onPlantClick`.

### `SettingsView` (`src/components/SettingsView.tsx`)

Props: `{ notificationsEnabled: boolean; onToggleNotifications: () => void }`

Shows user profile card, notification toggle, app info (v1.0, Gemini AI), cloud sync note, and a sign-out button that calls `logout()` from `AuthContext`.

### `Onboarding` (`src/components/Onboarding.tsx`)

Three local modes: `landing → signup | login`. Supports Google OAuth and email/password auth. Validates presence + password length (≥ 6 chars) before calling Firebase. Maps Firebase error codes to user-friendly messages. Checks `!auth` before auth attempts and shows a Firebase config error if unconfigured.

---

## Types (`src/types.ts`)

```typescript
interface Plant {
  id: string;
  species: string;
  commonName: string;
  image: string;               // base64
  addedAt: number;             // Unix ms
  location?: 'indoor' | 'outdoor';
  healthStatus: PlantHealth;
  careSchedule: CareSchedule;
  history: CareEvent[];
  growthLog?: GrowthMilestone[]; // legacy only; photos live in the growth subcollection
  reminders?: { watering: boolean; pruningFertilizing: boolean; lastNotifiedAt?: number };
}

interface IdentificationResult {
  isPlant: boolean;            // false → show error card, never transition to result view
  species: string;
  commonName: string;
  confidence: number;          // 0–1
  location: 'indoor' | 'outdoor';
  health: PlantHealth;
  careSuggestions: Partial<CareSchedule>;
}

interface PlantHealth {
  status: 'healthy' | 'warning' | 'critical';
  assessment: string;
  issues: string[];
}

interface CareSchedule {
  watering: { frequency: string; lastWatered: number; nextWatered: number };
  sunlight: string;
  fertilizer?: string;
  pruning?: string;
}

interface CareEvent {
  id: string;
  type: 'watering' | 'fertilizing' | 'pruning' | 'health_check';
  timestamp: number;
  note?: string;
}

interface GrowthMilestone {
  id: string;
  image: string;               // base64
  timestamp: number;
  analysis: { status: string; description: string; growthDetected: boolean };
}
```

---

## Styling

Tailwind CSS v4 (via `@tailwindcss/vite`). Custom semantic color tokens defined in `src/index.css`:

| Token | Hex | Usage |
|---|---|---|
| `moss` | `#5A5A40` | Primary green — buttons, active states, headings |
| `terracotta` | `#C97C5D` | Accent / CTA — add button, errors, warnings |
| `sand` | `#F5F5F0` | Background |
| `stone` | `#333` | Body text |
| `clay` | `#E8E8DF` | Borders, muted surfaces |

Fonts: **Inter** (sans-serif body) + **Cormorant Garamond** (serif headings). Animations via `motion/react` (Framer Motion). Custom utilities: `no-scrollbar`, `pt-safe`, `pb-safe`.

---

## Testing

Vitest + jsdom + `@testing-library/react`. Tests are colocated with source files (`*.test.ts` / `*.test.tsx`).

| Test file | Coverage |
|---|---|
| `geminiService.test.ts` | Plant ID (success, empty response, 503 retry × 3, non-transient errors, base64 stripping, isPlant flag, growth analysis), Bearer token sent, no call when signed out |
| `tests/api-auth.test.ts` | Each `api/` handler: valid token accepted; missing/non-Bearer/malformed/expired/wrong-audience/wrong-issuer/unknown-key/no-sub tokens → 401 with no Gemini call; missing project ID → 500. Swaps Google's JWKS for a local key pair via `vi.mock('jose')` |
| `tests/firestore-rules/firestore.rules.test.ts` | Rules: owner CRUD incl. growth subcollection, other users and signed-out visitors denied, everything outside `users/{uid}/plants` denied. Excluded from `npm test`; run with `npm run test:rules` |
| `demoMode.test.ts` | Sample garden fills every calendar group, images exist in `public/demo/`, in-memory store CRUD + subscriptions + per-session isolation, canned AI without network |
| `App.demo.test.tsx` | Try Demo end to end through the real App: sample garden, plant detail with growth photos, care logged in memory, `?demo` link, exit back to sign-in, Settings in demo, no cloudSync/geminiService/fetch calls |
| `cloudSync.test.ts` | uploadPlantImage no-op, syncPlantToCloud path + mergeFields + timeout + size with 50 photos, growth subcollection add/subscribe, legacy growthLog migration, delete with photos, subscribe + sort |
| `firebase.test.ts` | Google sign-in, email login/register, error code mapping |
| `calendarUtils.test.ts` | getDaysUntilWatering, getWateringGroup, groupPlantsByWateringSchedule sort, filterPlantsByLocation |
| `growthUtils.test.ts` | selectPastGrowthImages ordering, original photo, limit of 3, missing images |
| `BottomNav.test.tsx` | Tab rendering, aria-selected, onTabChange callback |
| `CalendarView.test.tsx` | Empty state, group headers, plant cards, Water button interactions, stopPropagation |
| `SettingsView.test.tsx` | Rendering, notification toggle, sign-out |
| `Onboarding.test.tsx` | Screen modes, form validation, Firebase config error |

**Mocking pattern:** `vi.mock` factories are hoisted — shared mock functions are stored on `globalThis` so tests can access them after import.

---

## Unused Code

- `src/services/storage.ts` — IndexedDB wrapper (get/set). Not imported anywhere; plants are stored exclusively in Firestore.
