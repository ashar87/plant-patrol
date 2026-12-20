/**
 * Integration tests for cloudSync.ts
 * All Firebase SDK calls are mocked. No real network traffic.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Plant } from '../types';

// ─── Mock firebase/firestore (self-contained factory, no top-level refs) ──────
vi.mock('firebase/firestore', () => {
  const setDoc = vi.fn();
  const deleteDoc = vi.fn();
  const onSnapshot = vi.fn();
  const doc = vi.fn((_db: unknown, path: string) => ({ path }));
  const collection = vi.fn((_db: unknown, path: string) => ({ path }));
  const query = vi.fn();
  const orderBy = vi.fn((field: string, dir: string) => ({ field, dir }));
  const getDocs = vi.fn();
  const deleteField = vi.fn(() => '__deleteField__');
  const batch = { set: vi.fn(), update: vi.fn(), commit: vi.fn() };
  const writeBatch = vi.fn(() => batch);

  (globalThis as any).__firestoreMocks = {
    setDoc, deleteDoc, onSnapshot, doc, collection, query, orderBy, getDocs, deleteField, writeBatch,
    batchSet: batch.set, batchUpdate: batch.update, batchCommit: batch.commit,
  };

  return { doc, setDoc, deleteDoc, onSnapshot, collection, query, orderBy, getDocs, deleteField, writeBatch };
});

vi.mock('firebase/storage', () => {
  const ref = vi.fn((s, path) => ({ path }));
  const uploadString = vi.fn();
  const getDownloadURL = vi.fn();
  const deleteObject = vi.fn();

  (globalThis as any).__storageMocks = { ref, uploadString, getDownloadURL, deleteObject };

  return { ref, uploadString, getDownloadURL, deleteObject };
});

vi.mock('./firebase', () => ({
  db: { _type: 'firestore-mock' },
  storage: { _type: 'storage-mock' },
  auth: null,
}));

import {
  uploadPlantImage,
  syncPlantToCloud,
  deletePlantFromCloud,
  subscribeToPlants,
  addGrowthMilestone,
  subscribeToGrowthLog,
  migrateLegacyGrowthLog,
  toPlantDocument,
} from './cloudSync';
import { GrowthMilestone } from '../types';

const mocks = () => (globalThis as any).__firestoreMocks as {
  setDoc: ReturnType<typeof vi.fn>;
  deleteDoc: ReturnType<typeof vi.fn>;
  onSnapshot: ReturnType<typeof vi.fn>;
  doc: ReturnType<typeof vi.fn>;
  collection: ReturnType<typeof vi.fn>;
  query: ReturnType<typeof vi.fn>;
  orderBy: ReturnType<typeof vi.fn>;
  getDocs: ReturnType<typeof vi.fn>;
  deleteField: ReturnType<typeof vi.fn>;
  writeBatch: ReturnType<typeof vi.fn>;
  batchSet: ReturnType<typeof vi.fn>;
  batchUpdate: ReturnType<typeof vi.fn>;
  batchCommit: ReturnType<typeof vi.fn>;
};

// mockReset() also clears implementations, so restore the ones the code relies on.
function resetFirestoreMocks() {
  const m = mocks();
  Object.values(m).forEach(fn => fn.mockReset());
  m.doc.mockImplementation((_db: unknown, path: string) => ({ path }));
  m.collection.mockImplementation((_db: unknown, path: string) => ({ path }));
  m.orderBy.mockImplementation((field: string, dir: string) => ({ field, dir }));
  m.deleteField.mockReturnValue('__deleteField__');
  m.writeBatch.mockReturnValue({ set: m.batchSet, update: m.batchUpdate, commit: m.batchCommit });
  m.getDocs.mockResolvedValue({ docs: [] });
}

// A compressed 1024px JPEG as base64 is typically 100-300 KB. Use 300 KB to be safe.
const PHOTO = 'data:image/jpeg;base64,' + 'A'.repeat(300 * 1024);
const ONE_MIB = 1024 * 1024;

function makeMilestone(i: number, overrides: Partial<GrowthMilestone> = {}): GrowthMilestone {
  return {
    id: `g${i}`,
    image: PHOTO,
    timestamp: 1700000000000 + i * 86400000,
    analysis: { status: 'Improved', description: `Week ${i}`, growthDetected: true },
    ...overrides,
  };
}

const storageMocks = () => (globalThis as any).__storageMocks as {
  ref: ReturnType<typeof vi.fn>;
  uploadString: ReturnType<typeof vi.fn>;
  getDownloadURL: ReturnType<typeof vi.fn>;
  deleteObject: ReturnType<typeof vi.fn>;
};

// ─── Test data ────────────────────────────────────────────────────────────────

const USER_ID = 'user-123';

function makePlant(overrides: Partial<Plant> = {}): Plant {
  return {
    id: 'plant-abc',
    species: 'Monstera deliciosa',
    commonName: 'Swiss Cheese Plant',
    image: 'data:image/jpeg;base64,abc',
    addedAt: 1700000000000,
    location: 'indoor',
    healthStatus: { status: 'healthy', assessment: 'Good', issues: [] },
    careSchedule: {
      watering: { frequency: 'Weekly', lastWatered: 1700000000000, nextWatered: 1700604800000 },
      sunlight: 'Indirect light',
    },
    history: [],
    growthLog: [],
    ...overrides,
  };
}

// ─── uploadPlantImage ─────────────────────────────────────────────────────────

describe('uploadPlantImage', () => {
  it('returns the base64 string as-is (Storage bypass)', async () => {
    const b64 = 'data:image/jpeg;base64,abc123';
    expect(await uploadPlantImage(USER_ID, 'plant-1', b64)).toBe(b64);
  });

  it('works for milestone images with same passthrough', async () => {
    const b64 = 'data:image/jpeg;base64,milestone';
    expect(await uploadPlantImage(USER_ID, 'plant-1', b64, true, 'ms-1')).toBe(b64);
  });
});

// ─── syncPlantToCloud ─────────────────────────────────────────────────────────

describe('syncPlantToCloud', () => {
  beforeEach(resetFirestoreMocks);

  it('calls setDoc with the correct Firestore path', async () => {
    mocks().setDoc.mockResolvedValueOnce(undefined);
    const plant = makePlant();

    await syncPlantToCloud(USER_ID, plant);

    expect(mocks().doc).toHaveBeenCalledWith(expect.anything(), `users/${USER_ID}/plants/${plant.id}`);
    const { growthLog, ...expected } = plant;
    expect(mocks().setDoc).toHaveBeenCalledWith(
      expect.anything(), expected, { mergeFields: Object.keys(expected) },
    );
  });

  it('never writes growthLog, so a legacy array on the document is left for the migration', async () => {
    mocks().setDoc.mockResolvedValueOnce(undefined);
    await syncPlantToCloud(USER_ID, makePlant({ growthLog: [makeMilestone(1)] }));

    const [, data, options] = mocks().setDoc.mock.calls[0];
    expect(data).not.toHaveProperty('growthLog');
    expect(options.mergeFields).not.toContain('growthLog');
  });

  it('drops undefined optional fields, which Firestore would reject', async () => {
    mocks().setDoc.mockResolvedValueOnce(undefined);
    await syncPlantToCloud(USER_ID, makePlant({ location: undefined }));

    const [, data, options] = mocks().setDoc.mock.calls[0];
    expect(data).not.toHaveProperty('location');
    expect(options.mergeFields).not.toContain('location');
  });

  it('resolves without error on success', async () => {
    mocks().setDoc.mockResolvedValueOnce(undefined);
    await expect(syncPlantToCloud(USER_ID, makePlant())).resolves.toBeUndefined();
  });

  it('throws when setDoc rejects', async () => {
    mocks().setDoc.mockRejectedValueOnce(new Error('Write failed'));
    await expect(syncPlantToCloud(USER_ID, makePlant())).rejects.toThrow('Write failed');
  });

  it('times out after 10 seconds if setDoc hangs', async () => {
    vi.useFakeTimers();
    mocks().setDoc.mockImplementationOnce(() => new Promise(() => {})); // never resolves

    const promise = syncPlantToCloud(USER_ID, makePlant());
    vi.advanceTimersByTime(10001);

    await expect(promise).rejects.toThrow('Firestore timeout');
    vi.useRealTimers();
  });

  it('keeps the plant document far under 1 MiB however many growth photos the plant has', async () => {
    mocks().setDoc.mockResolvedValue(undefined);
    const growthLog = Array.from({ length: 50 }, (_, i) => makeMilestone(i));
    const plant = makePlant({ growthLog });

    await syncPlantToCloud(USER_ID, plant);
    const [, data] = mocks().setDoc.mock.calls[0];
    // 50 photos embedded would be ~15 MiB; the stored plant record is only the main photo + fields.
    expect(JSON.stringify(growthLog).length).toBeGreaterThan(10 * ONE_MIB);
    expect(JSON.stringify(data).length).toBeLessThan(ONE_MIB);
  });
});

// ─── deletePlantFromCloud ─────────────────────────────────────────────────────

describe('deletePlantFromCloud', () => {
  beforeEach(resetFirestoreMocks);

  it('calls deleteDoc with the correct path', async () => {
    mocks().deleteDoc.mockResolvedValueOnce(undefined);
    await deletePlantFromCloud(USER_ID, 'plant-abc');

    expect(mocks().doc).toHaveBeenCalledWith(expect.anything(), `users/${USER_ID}/plants/plant-abc`);
    expect(mocks().deleteDoc).toHaveBeenCalledTimes(1);
  });

  it('resolves without error on success', async () => {
    mocks().deleteDoc.mockResolvedValueOnce(undefined);
    await expect(deletePlantFromCloud(USER_ID, 'plant-abc')).resolves.toBeUndefined();
  });

  it('throws when deleteDoc rejects', async () => {
    mocks().deleteDoc.mockRejectedValueOnce(new Error('Delete failed'));
    await expect(deletePlantFromCloud(USER_ID, 'plant-abc')).rejects.toThrow('Delete failed');
  });
});

// ─── subscribeToPlants ────────────────────────────────────────────────────────

describe('subscribeToPlants', () => {
  beforeEach(resetFirestoreMocks);

  it('calls onSnapshot and returns an unsubscribe function', () => {
    const mockUnsub = vi.fn();
    mocks().onSnapshot.mockReturnValueOnce(mockUnsub);

    const unsub = subscribeToPlants(USER_ID, vi.fn());
    expect(mocks().onSnapshot).toHaveBeenCalledTimes(1);
    expect(typeof unsub).toBe('function');
  });

  it('delivers plants sorted by addedAt descending', () => {
    const callback = vi.fn();
    const older = makePlant({ id: 'old', addedAt: 1000 });
    const newer = makePlant({ id: 'new', addedAt: 9000 });

    mocks().onSnapshot.mockImplementationOnce((_: any, onNext: Function) => {
      onNext({ forEach: (fn: Function) => [older, newer].forEach(p => fn({ data: () => p })) });
      return vi.fn();
    });

    subscribeToPlants(USER_ID, callback);
    const plants = callback.mock.calls[0][0] as Plant[];
    expect(plants[0].id).toBe('new');
    expect(plants[1].id).toBe('old');
  });

  it('calls callback with empty array for empty snapshot', () => {
    const callback = vi.fn();
    mocks().onSnapshot.mockImplementationOnce((_: any, onNext: Function) => {
      onNext({ forEach: () => {} });
      return vi.fn();
    });

    subscribeToPlants(USER_ID, callback);
    expect(callback).toHaveBeenCalledWith([]);
  });

  it('the returned unsubscribe can be called without error', () => {
    const mockUnsub = vi.fn();
    mocks().onSnapshot.mockReturnValueOnce(mockUnsub);

    const unsub = subscribeToPlants(USER_ID, vi.fn());
    expect(() => unsub()).not.toThrow();
    expect(mockUnsub).toHaveBeenCalledTimes(1);
  });
});

// ─── toPlantDocument ──────────────────────────────────────────────────────────

describe('toPlantDocument', () => {
  it('removes growthLog and undefined fields and keeps everything else', () => {
    const plant = makePlant({ growthLog: [makeMilestone(1)], location: undefined });
    const data = toPlantDocument(plant);
    expect(data).not.toHaveProperty('growthLog');
    expect(data).not.toHaveProperty('location');
    expect(data.id).toBe(plant.id);
    expect(data.careSchedule).toEqual(plant.careSchedule);
  });
});

// ─── addGrowthMilestone ───────────────────────────────────────────────────────

describe('addGrowthMilestone', () => {
  beforeEach(resetFirestoreMocks);

  it('writes the photo to its own document in the growth subcollection', async () => {
    mocks().setDoc.mockResolvedValueOnce(undefined);
    const milestone = makeMilestone(7);

    await addGrowthMilestone(USER_ID, 'plant-abc', milestone);

    expect(mocks().doc).toHaveBeenCalledWith(expect.anything(), `users/${USER_ID}/plants/plant-abc/growth/g7`);
    expect(mocks().setDoc).toHaveBeenCalledWith({ path: `users/${USER_ID}/plants/plant-abc/growth/g7` }, milestone);
  });

  it('each photo document stays under 1 MiB, so the 50th photo saves like the 1st', async () => {
    mocks().setDoc.mockResolvedValue(undefined);
    for (let i = 0; i < 50; i++) {
      await addGrowthMilestone(USER_ID, 'plant-abc', makeMilestone(i));
    }
    expect(mocks().setDoc).toHaveBeenCalledTimes(50);
    for (const [, data] of mocks().setDoc.mock.calls) {
      expect(JSON.stringify(data).length).toBeLessThan(ONE_MIB);
    }
  });

  it('throws when the write fails', async () => {
    mocks().setDoc.mockRejectedValueOnce(new Error('Write failed'));
    await expect(addGrowthMilestone(USER_ID, 'plant-abc', makeMilestone(1))).rejects.toThrow('Write failed');
  });

  it('times out after 10 seconds if the write hangs', async () => {
    vi.useFakeTimers();
    mocks().setDoc.mockImplementationOnce(() => new Promise(() => {}));

    const promise = addGrowthMilestone(USER_ID, 'plant-abc', makeMilestone(1));
    vi.advanceTimersByTime(10001);

    await expect(promise).rejects.toThrow('Firestore timeout');
    vi.useRealTimers();
  });
});

// ─── subscribeToGrowthLog ─────────────────────────────────────────────────────

describe('subscribeToGrowthLog', () => {
  beforeEach(resetFirestoreMocks);

  it('listens to the growth subcollection ordered newest first', () => {
    mocks().onSnapshot.mockReturnValueOnce(vi.fn());
    subscribeToGrowthLog(USER_ID, 'plant-abc', vi.fn());

    expect(mocks().collection).toHaveBeenCalledWith(expect.anything(), `users/${USER_ID}/plants/plant-abc/growth`);
    expect(mocks().orderBy).toHaveBeenCalledWith('timestamp', 'desc');
  });

  it('delivers the milestones from the snapshot', () => {
    const callback = vi.fn();
    const log = [makeMilestone(2), makeMilestone(1)];
    mocks().onSnapshot.mockImplementationOnce((_: any, onNext: Function) => {
      onNext({ forEach: (fn: Function) => log.forEach(m => fn({ data: () => m })) });
      return vi.fn();
    });

    subscribeToGrowthLog(USER_ID, 'plant-abc', callback);
    expect(callback).toHaveBeenCalledWith(log);
  });

  it('returns the unsubscribe function', () => {
    const mockUnsub = vi.fn();
    mocks().onSnapshot.mockReturnValueOnce(mockUnsub);
    subscribeToGrowthLog(USER_ID, 'plant-abc', vi.fn())();
    expect(mockUnsub).toHaveBeenCalledTimes(1);
  });
});

// ─── migrateLegacyGrowthLog ───────────────────────────────────────────────────

describe('migrateLegacyGrowthLog', () => {
  beforeEach(resetFirestoreMocks);

  it('copies each photo to the subcollection and removes the array in one batch', async () => {
    mocks().batchCommit.mockResolvedValueOnce(undefined);
    const legacy = [makeMilestone(1), makeMilestone(2), makeMilestone(3)];

    const moved = await migrateLegacyGrowthLog(USER_ID, 'plant-abc', legacy);

    expect(moved).toBe(3);
    expect(mocks().batchSet).toHaveBeenCalledTimes(3);
    legacy.forEach((m, i) => {
      expect(mocks().batchSet).toHaveBeenNthCalledWith(
        i + 1, { path: `users/${USER_ID}/plants/plant-abc/growth/${m.id}` }, m,
      );
    });
    expect(mocks().batchUpdate).toHaveBeenCalledWith(
      { path: `users/${USER_ID}/plants/plant-abc` }, { growthLog: '__deleteField__' },
    );
    expect(mocks().batchCommit).toHaveBeenCalledTimes(1);
  });

  it('keeps photo ids, so running it twice does not duplicate photos', async () => {
    mocks().batchCommit.mockResolvedValue(undefined);
    const legacy = [makeMilestone(1)];

    await migrateLegacyGrowthLog(USER_ID, 'plant-abc', legacy);
    await migrateLegacyGrowthLog(USER_ID, 'plant-abc', legacy);

    const paths = mocks().batchSet.mock.calls.map(([ref]) => ref.path);
    expect(new Set(paths).size).toBe(1);
  });

  it('gives a stable id to old photos that have none', async () => {
    mocks().batchCommit.mockResolvedValueOnce(undefined);
    await migrateLegacyGrowthLog(USER_ID, 'plant-abc', [makeMilestone(1, { id: '' })]);

    const [ref, data] = mocks().batchSet.mock.calls[0];
    expect(data.id).toBe('legacy-1700086400000-0');
    expect(ref.path).toBe(`users/${USER_ID}/plants/plant-abc/growth/legacy-1700086400000-0`);
  });

  it('rejects when the batch fails, leaving the old data for a retry', async () => {
    mocks().batchCommit.mockRejectedValueOnce(new Error('Permission denied'));
    await expect(migrateLegacyGrowthLog(USER_ID, 'plant-abc', [makeMilestone(1)])).rejects.toThrow('Permission denied');
  });
});

// ─── subscribeToPlants migration ──────────────────────────────────────────────

describe('subscribeToPlants with legacy growth photos', () => {
  beforeEach(resetFirestoreMocks);

  const emitSnapshot = (plants: Plant[]) => {
    let onNext: Function = () => {};
    mocks().onSnapshot.mockImplementationOnce((_: any, next: Function) => {
      onNext = next;
      return vi.fn();
    });
    return {
      fire: (list = plants) => onNext({ forEach: (fn: Function) => list.forEach(p => fn({ data: () => p })) }),
    };
  };

  it('migrates a plant that still has an embedded growthLog and delivers it without the photos', async () => {
    mocks().batchCommit.mockResolvedValue(undefined);
    const legacyPlant = makePlant({ id: 'legacy', growthLog: [makeMilestone(1), makeMilestone(2)] });
    const callback = vi.fn();
    const snap = emitSnapshot([legacyPlant]);

    subscribeToPlants(USER_ID, callback);
    snap.fire();
    await vi.waitFor(() => expect(mocks().batchCommit).toHaveBeenCalledTimes(1));

    expect(mocks().batchSet).toHaveBeenCalledTimes(2);
    expect(callback.mock.calls[0][0][0].growthLog).toEqual([]);
  });

  it('does not touch plants that are already migrated', () => {
    const snap = emitSnapshot([makePlant({ growthLog: [] }), makePlant({ id: 'p2', growthLog: undefined })]);
    subscribeToPlants(USER_ID, vi.fn());
    snap.fire();
    expect(mocks().writeBatch).not.toHaveBeenCalled();
  });

  it('does not start a second migration for the same plant while one is running', async () => {
    let finish: Function = () => {};
    mocks().batchCommit.mockImplementationOnce(() => new Promise(r => { finish = r; }));
    const legacyPlant = makePlant({ id: 'busy', growthLog: [makeMilestone(1)] });
    const snap = emitSnapshot([legacyPlant]);

    subscribeToPlants(USER_ID, vi.fn());
    snap.fire();
    snap.fire();
    expect(mocks().writeBatch).toHaveBeenCalledTimes(1);
    finish();
  });

  it('logs and carries on when a migration fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks().batchCommit.mockRejectedValueOnce(new Error('offline'));
    const callback = vi.fn();
    const snap = emitSnapshot([makePlant({ id: 'flaky', growthLog: [makeMilestone(1)] })]);

    subscribeToPlants(USER_ID, callback);
    snap.fire();

    expect(callback).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalled());
    errorSpy.mockRestore();
  });
});

// ─── deletePlantFromCloud with growth photos ──────────────────────────────────

describe('deletePlantFromCloud with growth photos', () => {
  beforeEach(resetFirestoreMocks);

  it('deletes every growth photo document and then the plant', async () => {
    const photoRefs = [{ path: 'a' }, { path: 'b' }];
    mocks().getDocs.mockResolvedValueOnce({ docs: photoRefs.map(ref => ({ ref })) });
    mocks().deleteDoc.mockResolvedValue(undefined);

    await deletePlantFromCloud(USER_ID, 'plant-abc');

    expect(mocks().collection).toHaveBeenCalledWith(expect.anything(), `users/${USER_ID}/plants/plant-abc/growth`);
    expect(mocks().deleteDoc).toHaveBeenCalledTimes(3);
    expect(mocks().deleteDoc).toHaveBeenNthCalledWith(1, photoRefs[0]);
    expect(mocks().deleteDoc).toHaveBeenNthCalledWith(2, photoRefs[1]);
    expect(mocks().deleteDoc).toHaveBeenLastCalledWith({ path: `users/${USER_ID}/plants/plant-abc` });
  });
});
