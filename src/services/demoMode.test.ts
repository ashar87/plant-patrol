/**
 * Tests for demoMode.ts: the sample garden, the in-memory store and the canned AI.
 * No mocks: the demo must work with no Firebase and no network.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { buildDemoGarden, createDemoAi, createDemoStore, DEMO_IDENTIFICATIONS, DEMO_USER_ID } from './demoMode';
import { groupPlantsByWateringSchedule } from '../utils/calendarUtils';
import { Plant } from '../types';

const NOW = new Date(2026, 5, 15, 10, 0, 0).getTime(); // 15 June, 10:00 local time

const publicFile = (url: string) => path.resolve(__dirname, '../../public', url.replace(/^\//, ''));

afterEach(() => vi.restoreAllMocks());

describe('buildDemoGarden', () => {
  const garden = buildDemoGarden(NOW);

  it('has several plants, indoor and outdoor, healthy and not', () => {
    expect(garden.plants.length).toBeGreaterThanOrEqual(4);
    expect(new Set(garden.plants.map(p => p.location))).toEqual(new Set(['indoor', 'outdoor']));
    const statuses = garden.plants.map(p => p.healthStatus.status);
    expect(statuses).toContain('healthy');
    expect(statuses).toContain('warning');
  });

  it('fills every group of the watering calendar', () => {
    const groups = groupPlantsByWateringSchedule(garden.plants, NOW);
    for (const group of ['overdue', 'today', 'tomorrow', 'upcoming'] as const) {
      expect(groups[group].length, group).toBeGreaterThan(0);
    }
  });

  it('gives every plant a care schedule, history and unique id', () => {
    const ids = garden.plants.map(p => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of garden.plants) {
      expect(p.careSchedule.watering.frequency).toBeTruthy();
      expect(p.careSchedule.sunlight).toBeTruthy();
      expect(p.history.length).toBeGreaterThan(0);
      expect(p.addedAt).toBeLessThan(NOW);
    }
  });

  it('includes growth photos that belong to sample plants', () => {
    const ids = new Set(garden.plants.map(p => p.id));
    const entries = Object.entries(garden.growth);
    expect(entries.length).toBeGreaterThan(0);
    for (const [plantId, log] of entries) {
      expect(ids.has(plantId)).toBe(true);
      expect(log.length).toBeGreaterThan(0);
    }
  });

  it('only uses the bundled illustrations, which all exist', () => {
    const images = [
      ...garden.plants.map(p => p.image),
      ...Object.values(garden.growth).flat().map(m => m.image),
    ];
    for (const src of images) {
      expect(src).toMatch(/^\/demo\/[a-z0-9-]+\.svg$/);
      expect(existsSync(publicFile(src)), src).toBe(true);
    }
  });
});

describe('createDemoStore', () => {
  const plant = (id: string, addedAt: number): Plant => ({
    ...buildDemoGarden(NOW).plants[0], id, addedAt,
  });

  it('delivers the sample garden newest first, with growthLog emptied', () => {
    const store = createDemoStore(buildDemoGarden(NOW));
    const cb = vi.fn();
    store.subscribeToPlants(DEMO_USER_ID, cb);
    const plants: Plant[] = cb.mock.calls[0][0];
    expect(plants.length).toBe(buildDemoGarden(NOW).plants.length);
    expect(plants.map(p => p.addedAt)).toEqual([...plants.map(p => p.addedAt)].sort((a, b) => b - a));
    expect(plants.every(p => Array.isArray(p.growthLog) && p.growthLog.length === 0)).toBe(true);
  });

  it('saves, updates and deletes plants and tells subscribers', async () => {
    const store = createDemoStore({ plants: [], growth: {} });
    const cb = vi.fn();
    const unsubscribe = store.subscribeToPlants(DEMO_USER_ID, cb);

    await store.syncPlantToCloud(DEMO_USER_ID, plant('a', 1));
    await store.syncPlantToCloud(DEMO_USER_ID, plant('b', 2));
    expect(cb.mock.lastCall![0].map((p: Plant) => p.id)).toEqual(['b', 'a']);

    await store.syncPlantToCloud(DEMO_USER_ID, { ...plant('a', 1), commonName: 'Renamed' });
    expect(cb.mock.lastCall![0].find((p: Plant) => p.id === 'a').commonName).toBe('Renamed');

    await store.deletePlantFromCloud(DEMO_USER_ID, 'b');
    expect(cb.mock.lastCall![0].map((p: Plant) => p.id)).toEqual(['a']);

    unsubscribe();
    const calls = cb.mock.calls.length;
    await store.deletePlantFromCloud(DEMO_USER_ID, 'a');
    expect(cb.mock.calls.length).toBe(calls);
  });

  it('keeps growth photos per plant, newest first', async () => {
    const store = createDemoStore({ plants: [], growth: {} });
    const cb = vi.fn();
    store.subscribeToGrowthLog(DEMO_USER_ID, 'p1', cb);
    expect(cb).toHaveBeenLastCalledWith([]);

    const milestone = (id: string, timestamp: number) => ({
      id, timestamp, image: 'data:image/jpeg;base64,AAA', analysis: { status: 'ok', description: 'd', growthDetected: true },
    });
    await store.addGrowthMilestone(DEMO_USER_ID, 'p1', milestone('old', 1));
    await store.addGrowthMilestone(DEMO_USER_ID, 'p1', milestone('new', 2));
    await store.addGrowthMilestone(DEMO_USER_ID, 'p2', milestone('other', 3));
    expect(cb.mock.lastCall![0].map((m: { id: string }) => m.id)).toEqual(['new', 'old']);
  });

  it('gives each demo session its own copy of the garden', async () => {
    const first = createDemoStore();
    const second = createDemoStore();
    const firstCb = vi.fn();
    const secondCb = vi.fn();
    first.subscribeToPlants(DEMO_USER_ID, firstCb);
    second.subscribeToPlants(DEMO_USER_ID, secondCb);
    const id = firstCb.mock.lastCall![0][0].id;
    await first.deletePlantFromCloud(DEMO_USER_ID, id);
    expect(firstCb.mock.lastCall![0].some((p: Plant) => p.id === id)).toBe(false);
    expect(secondCb.mock.lastCall![0].some((p: Plant) => p.id === id)).toBe(true);
  });

  it('returns uploaded photos unchanged, like the cloud store', async () => {
    const store = createDemoStore();
    await expect(store.uploadPlantImage(DEMO_USER_ID, 'p', 'data:image/jpeg;base64,XYZ')).resolves.toBe('data:image/jpeg;base64,XYZ');
  });
});

describe('createDemoAi', () => {
  it('returns canned identifications in turn without calling the network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const ai = createDemoAi(0);
    const results = [];
    for (let i = 0; i <= DEMO_IDENTIFICATIONS.length; i++) results.push(await ai.identifyPlant('data:image/jpeg;base64,AAA'));
    expect(results.map(r => r.commonName)).toEqual([...DEMO_IDENTIFICATIONS.map(r => r.commonName), DEMO_IDENTIFICATIONS[0].commonName]);
    expect(results.every(r => r.isPlant)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('hands out copies, so editing a result does not change the samples', async () => {
    const ai = createDemoAi(0);
    const result = await ai.identifyPlant('x');
    result.commonName = 'Changed';
    expect(DEMO_IDENTIFICATIONS[0].commonName).not.toBe('Changed');
  });

  it('uses the corrected name on reanalysis', async () => {
    const result = await createDemoAi(0).reanalyzeWithCorrectName('x', 'Rubber Plant', 'Ficus elastica');
    expect(result.commonName).toBe('Rubber Plant');
    expect(result.species).toBe('Ficus elastica');
  });

  it('returns a growth report with a health status', async () => {
    const report = await createDemoAi(0).analyzeGrowth('x', []);
    expect(report.growthDetected).toBe(true);
    expect(report.description).toBeTruthy();
    expect(['healthy', 'warning', 'critical']).toContain(report.health.status);
  });
});
