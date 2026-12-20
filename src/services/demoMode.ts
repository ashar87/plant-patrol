/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Demo mode: a sample garden that anyone can explore without an account.
 *
 * Everything here runs in the browser. The demo never signs in, never touches Firestore and
 * never calls the api/ functions, so it cannot read or change a real user's data and cannot
 * spend the Gemini quota. AI results are canned. State lives in memory and is gone when the
 * tab is closed or the demo is exited.
 *
 * The store and AI objects have the same shape as cloudSync.ts and geminiService.ts, so
 * App.tsx swaps them in without branching on every call.
 */

import { CareEvent, GrowthMilestone, IdentificationResult, Plant, PlantHealth, SeasonalCare } from '../types';
import { calculateNextSeasonalCareDate } from '../utils/calendarUtils';

export const DEMO_USER_ID = 'demo';

const DAY = 24 * 60 * 60 * 1000;

/** Illustrations in public/demo/. Drawn for this app, so no real photos or personal data. */
export const demoImage = (name: string): string => `/demo/${name}.svg`;

const seasonal = (now: number, instructions: string, frequencyDays: number, activeMonths: number[], lastCompletedDaysAgo: number): SeasonalCare => {
  const lastCompleted = now - lastCompletedDaysAgo * DAY;
  return {
    instructions,
    frequencyDays,
    activeMonths,
    lastCompleted,
    nextScheduled: calculateNextSeasonalCareDate(lastCompleted, frequencyDays, activeMonths),
  };
};

/** Care history, newest first like the app stores it. */
const events = (now: number, list: [CareEvent['type'], number, string?][]): CareEvent[] =>
  list
    .map(([type, daysAgo, note], i): CareEvent => ({
      id: `demo-event-${type}-${i}`,
      type,
      timestamp: now - daysAgo * DAY,
      ...(note && { note }),
    }))
    .sort((a, b) => b.timestamp - a.timestamp);

/** Watering is due at 6 PM on a day relative to today, so every calendar group has a plant. */
const dueOn = (now: number, dayOffset: number): number => {
  const d = new Date(now + dayOffset * DAY);
  d.setHours(18, 0, 0, 0);
  return d.getTime();
};

export interface DemoGarden {
  plants: Plant[];
  growth: Record<string, GrowthMilestone[]>;
}

/** The sample garden, with dates relative to `now` so it always looks current. */
export function buildDemoGarden(now = Date.now()): DemoGarden {
  const healthy = (assessment: string): PlantHealth => ({ status: 'healthy', assessment, issues: [] });

  const plants: Plant[] = [
    {
      id: 'demo-monstera',
      commonName: 'Swiss Cheese Plant',
      species: 'Monstera deliciosa',
      image: demoImage('monstera-1'),
      addedAt: now - 120 * DAY,
      location: 'indoor',
      healthStatus: healthy('Glossy, well-fenestrated leaves and a new leaf unfurling. No signs of pests or overwatering.'),
      careSchedule: {
        watering: { frequency: 'Every 7 days', lastWatered: now - 6 * DAY, nextWatered: dueOn(now, 1) },
        sunlight: 'Bright, indirect light',
        fertilizer: seasonal(now, 'Balanced liquid fertilizer at half strength', 30, [3, 4, 5, 6, 7, 8, 9], 20),
        pruning: seasonal(now, 'Trim yellowing lower leaves and guide aerial roots to the moss pole', 90, [4, 5, 6], 60),
      },
      history: events(now, [
        ['watering', 6], ['health_check', 14, 'New leaf unfurling'], ['watering', 13], ['fertilizing', 20], ['watering', 20],
      ]),
      reminders: { watering: true, pruningFertilizing: true },
    },
    {
      id: 'demo-basil',
      commonName: 'Sweet Basil',
      species: 'Ocimum basilicum',
      image: demoImage('basil-1'),
      addedAt: now - 45 * DAY,
      location: 'outdoor',
      healthStatus: {
        status: 'warning',
        assessment: 'Vigorous growth, but a few lower leaves are yellowing. The soil looks dry: water deeply and pinch off flower buds to keep it leafy.',
        issues: ['Underwatering', 'Yellow lower leaves'],
      },
      careSchedule: {
        watering: { frequency: 'Every 2 days', lastWatered: now - 3 * DAY, nextWatered: dueOn(now, -1) },
        sunlight: 'Full sun, 6+ hours',
        fertilizer: seasonal(now, 'Light feed of organic liquid fertilizer', 21, [5, 6, 7, 8, 9], 10),
        pruning: seasonal(now, 'Pinch the top pair of leaves above a node to encourage bushy growth', 14, [5, 6, 7, 8, 9], 7),
      },
      history: events(now, [['watering', 3], ['pruning', 7, 'Pinched flower buds'], ['watering', 5], ['fertilizing', 10]]),
      reminders: { watering: true, pruningFertilizing: true },
    },
    {
      id: 'demo-fiddle',
      commonName: 'Fiddle Leaf Fig',
      species: 'Ficus lyrata',
      image: demoImage('fiddle-leaf-fig'),
      addedAt: now - 200 * DAY,
      location: 'indoor',
      healthStatus: {
        status: 'warning',
        assessment: 'Brown spots on two mid-level leaves suggest the roots stayed wet too long. Let the top 5 cm of soil dry out before watering and keep it away from cold drafts.',
        issues: ['Brown leaf spots', 'Possible overwatering'],
      },
      careSchedule: {
        watering: { frequency: 'Every 10 days', lastWatered: now - 10 * DAY, nextWatered: dueOn(now, 0) },
        sunlight: 'Bright light, some direct morning sun',
        fertilizer: seasonal(now, 'Nitrogen-rich fertilizer for figs', 30, [3, 4, 5, 6, 7, 8, 9], 25),
        pruning: 'Remove damaged leaves with clean shears; prune in spring to shape',
      },
      history: events(now, [['watering', 10], ['health_check', 12, 'Spotted brown patches'], ['watering', 20]]),
      reminders: { watering: true, pruningFertilizing: false },
    },
    {
      id: 'demo-lavender',
      commonName: 'English Lavender',
      species: 'Lavandula angustifolia',
      image: demoImage('lavender'),
      addedAt: now - 300 * DAY,
      location: 'outdoor',
      healthStatus: healthy('Healthy grey-green foliage and plenty of flower spikes. Drainage looks good.'),
      careSchedule: {
        watering: { frequency: 'Every 7 days', lastWatered: now - 3 * DAY, nextWatered: dueOn(now, 4) },
        sunlight: 'Full sun',
        pruning: seasonal(now, 'Cut back by a third after flowering, never into old wood', 365, [8, 9], 120),
      },
      history: events(now, [['watering', 3], ['watering', 10], ['pruning', 120, 'Post-bloom trim']]),
      reminders: { watering: true, pruningFertilizing: true },
    },
    {
      id: 'demo-snake',
      commonName: 'Snake Plant',
      species: 'Dracaena trifasciata',
      image: demoImage('snake-plant'),
      addedAt: now - 400 * DAY,
      location: 'indoor',
      healthStatus: healthy('Firm, upright leaves with crisp yellow margins. Thriving on very little water.'),
      careSchedule: {
        watering: { frequency: 'Every 3 weeks', lastWatered: now - 12 * DAY, nextWatered: dueOn(now, 9) },
        sunlight: 'Low to bright indirect light',
        fertilizer: seasonal(now, 'Cactus fertilizer at quarter strength', 60, [4, 5, 6, 7, 8], 40),
      },
      history: events(now, [['watering', 12], ['watering', 33]]),
      reminders: { watering: true, pruningFertilizing: true },
    },
  ];

  const growth: Record<string, GrowthMilestone[]> = {
    'demo-monstera': [
      {
        id: 'demo-growth-monstera-2',
        image: demoImage('monstera-3'),
        timestamp: now - 14 * DAY,
        analysis: {
          status: 'Thriving',
          description: 'Two new leaves since the last photo, both with more splits than the older ones: a sign the plant is maturing and getting enough light.',
          growthDetected: true,
        },
      },
      {
        id: 'demo-growth-monstera-1',
        image: demoImage('monstera-2'),
        timestamp: now - 60 * DAY,
        analysis: {
          status: 'Growing',
          description: 'One new leaf and longer petioles compared with the first photo. Fenestrations are starting to appear.',
          growthDetected: true,
        },
      },
    ],
    'demo-basil': [
      {
        id: 'demo-growth-basil-1',
        image: demoImage('basil-2'),
        timestamp: now - 4 * DAY,
        analysis: {
          status: 'Bushier',
          description: 'The plant has roughly tripled in volume since it was added. A few lower leaves are yellowing, so check watering.',
          growthDetected: true,
        },
      },
    ],
  };

  return { plants, growth };
}

// ── Store (same shape as cloudSync.ts) ────────────────────────────────────────

type PlantsListener = (plants: Plant[]) => void;
type GrowthListener = (log: GrowthMilestone[]) => void;

export interface PlantStore {
  uploadPlantImage: (userId: string, plantId: string, base64Image: string, isMilestone?: boolean, milestoneId?: string) => Promise<string>;
  syncPlantToCloud: (userId: string, plant: Plant) => Promise<void>;
  addGrowthMilestone: (userId: string, plantId: string, milestone: GrowthMilestone) => Promise<void>;
  subscribeToGrowthLog: (userId: string, plantId: string, callback: GrowthListener) => () => void;
  deletePlantFromCloud: (userId: string, plantId: string) => Promise<void>;
  subscribeToPlants: (userId: string, callback: PlantsListener) => () => void;
}

/** An in-memory store seeded with the sample garden. Nothing leaves the browser tab. */
export function createDemoStore(garden: DemoGarden = buildDemoGarden()): PlantStore {
  const plants = new Map<string, Plant>(garden.plants.map(p => [p.id, { ...p, growthLog: [] }]));
  const growth = new Map<string, GrowthMilestone[]>(Object.entries(garden.growth).map(([id, log]) => [id, [...log]]));
  const plantListeners = new Set<PlantsListener>();
  const growthListeners = new Map<string, Set<GrowthListener>>();

  const plantList = () => [...plants.values()].sort((a, b) => b.addedAt - a.addedAt);
  const growthList = (plantId: string) =>
    [...(growth.get(plantId) ?? [])].sort((a, b) => b.timestamp - a.timestamp);

  const emitPlants = () => plantListeners.forEach(cb => cb(plantList()));
  const emitGrowth = (plantId: string) => growthListeners.get(plantId)?.forEach(cb => cb(growthList(plantId)));

  return {
    uploadPlantImage: async (_userId, _plantId, base64Image) => base64Image,

    syncPlantToCloud: async (_userId, plant) => {
      const { growthLog: _growthLog, ...rest } = plant;
      plants.set(plant.id, { ...rest, growthLog: [] });
      emitPlants();
    },

    addGrowthMilestone: async (_userId, plantId, milestone) => {
      const log = (growth.get(plantId) ?? []).filter(m => m.id !== milestone.id);
      growth.set(plantId, [...log, milestone]);
      emitGrowth(plantId);
    },

    subscribeToGrowthLog: (_userId, plantId, callback) => {
      if (!growthListeners.has(plantId)) growthListeners.set(plantId, new Set());
      growthListeners.get(plantId)!.add(callback);
      callback(growthList(plantId));
      return () => { growthListeners.get(plantId)?.delete(callback); };
    },

    deletePlantFromCloud: async (_userId, plantId) => {
      plants.delete(plantId);
      growth.delete(plantId);
      emitPlants();
    },

    subscribeToPlants: (_userId, callback) => {
      plantListeners.add(callback);
      callback(plantList());
      return () => { plantListeners.delete(callback); };
    },
  };
}

// ── AI (same shape as geminiService.ts) ───────────────────────────────────────

export interface PlantAi {
  identifyPlant: (base64Image: string) => Promise<IdentificationResult>;
  reanalyzeWithCorrectName: (base64Image: string, commonName: string, species: string) => Promise<IdentificationResult>;
  analyzeGrowth: (newImage: string, pastImages: string[]) => Promise<any>;
}

/** Sample identifications, used in turn for each photo added in the demo. */
export const DEMO_IDENTIFICATIONS: IdentificationResult[] = [
  {
    isPlant: true,
    commonName: 'Golden Pothos',
    species: 'Epipremnum aureum',
    confidence: 0.94,
    location: 'indoor',
    health: { status: 'healthy', assessment: 'Even variegation and firm stems. A forgiving plant that is doing well.', issues: [] },
    careSuggestions: {
      watering: { frequency: 'Every 7 days', lastWatered: 0, nextWatered: 0 },
      sunlight: 'Medium to bright indirect light',
      fertilizer: { instructions: 'Balanced houseplant fertilizer', frequencyDays: 30, activeMonths: [3, 4, 5, 6, 7, 8, 9] },
      pruning: { instructions: 'Trim leggy vines just above a node to encourage fuller growth', frequencyDays: 60, activeMonths: [3, 4, 5, 6, 7, 8] },
    },
  },
  {
    isPlant: true,
    commonName: 'Peace Lily',
    species: 'Spathiphyllum wallisii',
    confidence: 0.89,
    location: 'indoor',
    health: {
      status: 'warning',
      assessment: 'Slight drooping and brown leaf tips, usually from dry soil or chlorinated water.',
      issues: ['Drooping leaves', 'Brown tips'],
    },
    careSuggestions: {
      watering: { frequency: 'Every 5 days', lastWatered: 0, nextWatered: 0 },
      sunlight: 'Low to medium indirect light',
      fertilizer: { instructions: 'Diluted balanced fertilizer', frequencyDays: 42, activeMonths: [4, 5, 6, 7, 8] },
    },
  },
  {
    isPlant: true,
    commonName: 'Aloe Vera',
    species: 'Aloe barbadensis miller',
    confidence: 0.92,
    location: 'outdoor',
    health: { status: 'healthy', assessment: 'Plump, upright leaves with no soft spots.', issues: [] },
    careSuggestions: {
      watering: { frequency: 'Every 14 days', lastWatered: 0, nextWatered: 0 },
      sunlight: 'Full sun to bright light',
      fertilizer: { instructions: 'Succulent fertilizer at half strength', frequencyDays: 60, activeMonths: [5, 6, 7, 8] },
    },
  },
];

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Canned AI answers, with a short pause so the app's loading screens still show. */
export function createDemoAi(delayMs = 1200): PlantAi {
  let next = 0;
  return {
    identifyPlant: async () => {
      await wait(delayMs);
      const result = DEMO_IDENTIFICATIONS[next % DEMO_IDENTIFICATIONS.length];
      next++;
      return structuredClone(result);
    },

    reanalyzeWithCorrectName: async (_image, commonName, species) => {
      await wait(delayMs);
      const base = DEMO_IDENTIFICATIONS[0];
      return {
        ...structuredClone(base),
        commonName,
        species,
        confidence: 1,
        health: { status: 'healthy', assessment: `Sample care plan for ${commonName}. Sign up to get a real one from Gemini.`, issues: [] },
      };
    },

    analyzeGrowth: async () => {
      await wait(delayMs);
      return {
        status: 'Growing',
        description: 'Sample growth report: new leaves since the last photo and good overall colour. Sign up to get a real comparison from Gemini.',
        growthDetected: true,
        health: { status: 'healthy', assessment: 'Looking healthy in the latest photo.', issues: [] },
      };
    },
  };
}
