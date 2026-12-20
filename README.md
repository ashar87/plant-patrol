# PlantPatrol

**AI-powered plant identification and care tracking, built as a mobile-first PWA and packaged for Android and iOS with Capacitor.**

Take a photo of a plant and PlantPatrol identifies it with Google Gemini, assesses its health, and builds a care schedule. From there it tracks watering, fertilising and pruning, reminds you when something is due, and keeps a photo log so you can see how each plant grows over time.

**[Try the live demo](https://plant-patrol-five.vercel.app/?demo)**: no account needed. It opens a sample garden with care schedules, health notes and growth photos.

## Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/identify.png" width="200" alt="AI identification result for a golden pothos, with a match score and a health assessment"></td>
    <td align="center"><img src="docs/screenshots/garden.png" width="200" alt="Garden grid of plant cards with health badges and next watering dates"></td>
    <td align="center"><img src="docs/screenshots/calendar.png" width="200" alt="Watering schedule grouped into overdue, today, tomorrow and upcoming"></td>
    <td align="center"><img src="docs/screenshots/growth.png" width="200" alt="Then vs Now growth comparison of a peace lily with an AI growth report"></td>
  </tr>
  <tr>
    <td align="center"><b>AI identification</b></td>
    <td align="center"><b>Garden</b></td>
    <td align="center"><b>Watering calendar</b></td>
    <td align="center"><b>Growth: Then vs Now</b></td>
  </tr>
</table>

<sub>Real plant photos and AI results from my own garden. Watering dates and the match score are sample values.</sub>

## Product thinking

### The problem and hypothesis

Every plant needs different watering, light and seasonal feeding, and decline is slow enough to go unnoticed, so care guides and memory stop working beyond a handful of plants.

**Hypothesis:** if one photo produces the identification, a tailored care plan and timely reminders, people will care for plants more consistently than when they research and schedule care themselves. It holds if users who add a plant complete most of their scheduled care in the following weeks.

### Key product decisions

| Decision | Rationale |
|---|---|
| Photo first, no forms | Value arrives before the user types anything. |
| Care plans generated per plant | Fertilising and pruning carry intervals and active months, so reminders follow the plant's season, not a fixed rule. |
| The user can overrule the AI | A corrected name regenerates the care plan for that species rather than patching it. Indoor/outdoor placement can also be changed. |
| Schedules follow what actually happened | Logging care moves the next due date, and reminders arrive at one time the user chooses. |
| Growth photos over time | A reason to return between waterings; each photo is compared with earlier ones and refreshes the health status. |
| One codebase for web, Android and iOS | Native notifications and haptics through Capacitor, without separate apps. |

### Designing for AI uncertainty

**In the app today**

- Every result shows the model's confidence as a match percentage.
- "Not this plant?" takes the correct name, tells Gemini not to re-identify, and regenerates health and care. The user can revert to the AI's name.
- Responses follow a JSON schema. A non-plant photo returns `isPlant: false` and a "try another photo" card instead of a result.
- Busy or rate-limited calls retry with backoff; other failures show in place with a retry option.

**Proposed evaluation (not yet built)**

- **Accuracy:** top-1 species match on a labelled photo set.
- **Calibration:** are 90% matches right 90% of the time? This sets a threshold for asking the user to confirm.
- **Recommendation quality:** compare care plans, especially watering, with horticultural references.
- **Failure modes:** blurry photos, look-alike species, dormant plants, and Southern Hemisphere users (seasonal months assume the Northern Hemisphere).

### Measuring success

PlantPatrol is an early-stage independent prototype with no analytics yet. These are proposed metrics for future validation.

**Proposed North Star:** weekly active users completing at least one scheduled plant care activity.

| Metric | What it validates |
|---|---|
| First plant successfully added | Photo-first onboarding works |
| Time to first care plan | Time to value |
| Correction rate, by confidence band | Confidence scores reflect real accuracy |
| On-time care completion rate | Reminders lead to action |
| 30-day retention | The routine outlasts novelty |
| Growth tracking adoption | Photo logs drive engagement |

### What I would validate next

- Whether people trust and follow AI care advice.
- Per-plant reminders against a daily digest, to limit notification fatigue.
- Whether growth tracking improves retention.
- Willingness to pay for pest and disease diagnostics.
- Asking for a second photo when confidence is low.

## Features

- **Photo identification.** Snap or upload a photo; Gemini returns the species, common name, confidence score, indoor/outdoor placement and a health assessment. Non-plant photos are detected and rejected with a friendly message.
- **"Not this plant?" correction.** If the AI gets it wrong, enter the right name and the care plan is regenerated for that plant.
- **Care schedules and reminders.** Watering frequency plus seasonal fertilising and pruning windows, with local notifications at a time of day you choose (native notifications on Android/iOS, the Notification API on the web).
- **Watering calendar.** Plants grouped into Overdue, Today, Tomorrow and Upcoming, with one-tap "Water" actions.
- **Growth tracking.** Add new photos over time; Gemini compares them with earlier ones and records whether growth was detected, with a before/after compare view.
- **Garden filters.** Filter your garden by indoor or outdoor plants.
- **Accounts and cloud sync.** Google or email sign-in with Firebase Auth; plants sync in real time across devices through Firestore.
- **Try Demo mode.** A "Try the Demo" button on the sign-in screen (or a `?demo` link) opens a sample garden without an account. It runs entirely in the browser with canned AI results, so it never touches Firestore or the Gemini quota.
- **Native feel.** Splash screen, status bar styling, haptics and Android back-button handling through Capacitor plugins.

## How I built it

I built PlantPatrol as an independent product experiment, to explore how AI-assisted development can shorten the path from product concept to working prototype. As a product manager and former software engineer, I defined the architecture, product requirements, acceptance criteria and testing approach, and used Claude Code to accelerate development, drawing on my experience building reusable AI development skills and workflows.

- **Iterative AI-assisted development.** [`CLAUDE.md`](CLAUDE.md) records architecture and conventions and is updated with each change.
- **Multimodal AI.** Gemini turns a photo and prompt into structured JSON that becomes the care schedule.
- **Human in the loop.** The AI proposes; the user confirms or corrects before anything is saved.
- **Testing.** Vitest covers the AI client, API auth, Firestore sync and rules, scheduling logic and key screens. A pre-push hook scans every push for secrets and personal data.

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

```mermaid
flowchart LR
    user(["User"])

    subgraph client["Client: React 19 + Vite (src/)"]
        direction TB
        ui["UI: Garden · Calendar · Settings<br/>Add plant · Plant detail"]
        auth["AuthContext"]
        services["Services<br/>geminiService · cloudSync · notificationService"]
        utils["Pure utils<br/>calendar and scheduling logic"]
        ui --> auth
        ui --> services
        ui --> utils
    end

    subgraph shells["Delivery"]
        direction TB
        pwa["PWA in the browser<br/>manifest + service worker"]
        cap["Capacitor 8 shell<br/>Android · iOS"]
        native["Native plugins<br/>Local Notifications · Haptics<br/>Status Bar · Splash Screen"]
        cap --> native
    end

    subgraph vercel["Vercel"]
        direction TB
        hosting["Static hosting (dist/)"]
        api["Serverless functions (api/)<br/>/api/identify · /api/reanalyze · /api/growth<br/>holds GEMINI_API_KEY, retries on 429/503"]
    end

    subgraph firebase["Firebase"]
        direction TB
        fauth["Firebase Auth<br/>Google · Email/Password"]
        firestore[("Cloud Firestore<br/>users/{uid}/plants/{plantId}<br/>photos stored as base64")]
    end

    gemini["Google Gemini API<br/>gemini-flash-latest"]

    user --> pwa
    user --> cap
    pwa --> client
    cap --> client
    hosting -. serves app .-> pwa
    services -- "fetch: photo + prompt" --> api
    api -- "REST" --> gemini
    auth -- "sign in" --> fauth
    services -- "setDoc / onSnapshot<br/>real-time sync" --> firestore
    services -- "reminders" --> native
```

**Identifying a plant, step by step**

```mermaid
sequenceDiagram
    actor U as User
    participant A as App (React)
    participant F as Vercel /api/identify
    participant G as Gemini
    participant D as Firestore

    U->>A: Take or upload a photo
    A->>A: Compress image to base64
    A->>F: POST photo
    F->>G: Prompt + image (API key stays server-side)
    G-->>F: Species, health, care plan (JSON)
    F-->>A: IdentificationResult
    alt Not a plant
        A-->>U: Friendly error, try again
    else Plant identified
        A-->>U: Result card with care schedule
        U->>A: Save to garden
        A->>D: setDoc users/{uid}/plants/{id}
        D-->>A: onSnapshot update (all devices)
        A->>A: Schedule watering and seasonal reminders
    end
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

The test suite covers the Gemini client (including retries, non-plant detection and the auth header), API token checks (`tests/api-auth.test.ts`), Firestore sync, Firebase auth flows, the calendar and scheduling utilities, the demo mode (including a check that it makes no Firestore or API calls), and the main UI components.

```bash
npm test
```

The Firebase auth tests expect the `VITE_FIREBASE_*` variables to be set.

The Firestore rules tests run separately because they need the Firestore emulator, which the script starts and stops for you:

```bash
npm run test:rules
```
