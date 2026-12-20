import {
  collection, doc, setDoc, getDocs, deleteDoc, query, onSnapshot, orderBy, writeBatch, deleteField,
} from 'firebase/firestore';
import { db } from './firebase';
import { Plant, GrowthMilestone } from '../types';

// Firestore layout:
//   users/{uid}/plants/{plantId}                 plant record (no growth photos)
//   users/{uid}/plants/{plantId}/growth/{id}     one document per growth photo
//
// Growth photos used to live in a `growthLog` array on the plant document. Each photo is
// a ~100-300 KB base64 string, so a plant with a handful of photos hit Firestore's 1 MiB
// document limit and every later save failed. Each photo now has its own document.

const plantPath = (userId: string, plantId: string) => `users/${userId}/plants/${plantId}`;
const growthPath = (userId: string, plantId: string) => `${plantPath(userId, plantId)}/growth`;

const FIRESTORE_TIMEOUT_MS = 10000;

const withTimeout = <T>(promise: Promise<T>): Promise<T> => {
  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("Firestore timeout: Could not connect to the database. Make sure you created the Firestore database in the Firebase Console.")), FIRESTORE_TIMEOUT_MS)
  );
  return Promise.race([promise, timeoutPromise]);
};

export const uploadPlantImage = async (userId: string, plantId: string, base64Image: string, isMilestone = false, milestoneId?: string): Promise<string> => {
  // Bypassing Firebase Storage completely to ensure the application remains 100% free
  // without requiring credit cards, billing profiles, or Blaze plan upgrades.
  // Image compression is handled at the client level; each image gets its own Firestore document.
  return base64Image;
};

/** The plant fields that are stored on the plant document (everything except growthLog). */
export const toPlantDocument = (plant: Plant): Record<string, unknown> => {
  const { growthLog: _growthLog, ...rest } = plant;
  // Firestore rejects undefined values, so drop optional fields that are unset.
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
};

export const syncPlantToCloud = async (userId: string, plant: Plant): Promise<void> => {
  if (!db) throw new Error("Firestore is not initialized.");

  const plantRef = doc(db, plantPath(userId, plant.id));
  const data = toPlantDocument(plant);

  // mergeFields replaces every field we write and leaves the rest alone. That keeps a
  // legacy `growthLog` array intact until migrateLegacyGrowthLog has copied it out, so a
  // save that races the migration can never drop a user's photos.
  await withTimeout(setDoc(plantRef, data, { mergeFields: Object.keys(data) }));
};

/** Saves one growth photo as its own document under the plant. */
export const addGrowthMilestone = async (userId: string, plantId: string, milestone: GrowthMilestone): Promise<void> => {
  if (!db) throw new Error("Firestore is not initialized.");

  const milestoneRef = doc(db, `${growthPath(userId, plantId)}/${milestone.id}`);
  await withTimeout(setDoc(milestoneRef, milestone));
};

/** Live growth photos for one plant, newest first. Returns an unsubscribe function. */
export const subscribeToGrowthLog = (userId: string, plantId: string, callback: (log: GrowthMilestone[]) => void) => {
  if (!db) return () => {};

  const q = query(collection(db, growthPath(userId, plantId)), orderBy('timestamp', 'desc'));
  return onSnapshot(q, (snapshot) => {
    const log: GrowthMilestone[] = [];
    snapshot.forEach((d) => {
      log.push(d.data() as GrowthMilestone);
    });
    callback(log);
  }, (error) => {
    console.error("Error fetching growth log from cloud:", error);
  });
};

/**
 * Moves an old embedded `growthLog` array into the growth subcollection, then removes the
 * array from the plant document. Runs as one atomic batch, so a failure leaves the old data
 * in place to retry. Safe to run more than once: each photo keeps its id.
 */
export const migrateLegacyGrowthLog = async (userId: string, plantId: string, legacyLog: GrowthMilestone[]): Promise<number> => {
  if (!db) throw new Error("Firestore is not initialized.");

  const batch = writeBatch(db);
  legacyLog.forEach((milestone, i) => {
    const id = milestone.id || `legacy-${milestone.timestamp ?? 0}-${i}`;
    batch.set(doc(db!, `${growthPath(userId, plantId)}/${id}`), { ...milestone, id });
  });
  batch.update(doc(db, plantPath(userId, plantId)), { growthLog: deleteField() });

  await withTimeout(batch.commit());
  return legacyLog.length;
};

export const deletePlantFromCloud = async (userId: string, plantId: string): Promise<void> => {
  if (!db) throw new Error("Firestore is not initialized.");

  // Firestore does not delete subcollections with their parent, so remove the photos first.
  const growthDocs = await getDocs(collection(db, growthPath(userId, plantId)));
  await Promise.all(growthDocs.docs.map((d) => deleteDoc(d.ref)));

  const plantRef = doc(db, plantPath(userId, plantId));
  await deleteDoc(plantRef);
};

// Plants whose migration is running, so repeated snapshots don't start it twice.
const migrationsInFlight = new Set<string>();

export const subscribeToPlants = (userId: string, callback: (plants: Plant[]) => void) => {
  if (!db) return () => {};

  const q = query(collection(db, `users/${userId}/plants`));
  const unsubscribe = onSnapshot(q, (snapshot) => {
    const plants: Plant[] = [];
    snapshot.forEach((d) => {
      const data = d.data() as Plant;
      const legacyLog = Array.isArray(data.growthLog) ? data.growthLog : [];

      if (legacyLog.length > 0) {
        const key = `${userId}/${data.id}`;
        if (!migrationsInFlight.has(key)) {
          migrationsInFlight.add(key);
          migrateLegacyGrowthLog(userId, data.id, legacyLog)
            .catch((error) => console.error(`Growth photo migration failed for plant ${data.id}:`, error))
            .finally(() => migrationsInFlight.delete(key));
        }
      }

      // Growth photos are loaded per plant with subscribeToGrowthLog.
      plants.push({ ...data, growthLog: [] });
    });
    // Sort by addedAt descending
    plants.sort((a, b) => b.addedAt - a.addedAt);
    callback(plants);
  }, (error) => {
    console.error("Error fetching plants from cloud:", error);
  });

  return unsubscribe;
};
