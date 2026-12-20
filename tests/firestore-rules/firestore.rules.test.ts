/**
 * Firestore security rules tests. Run with `npm run test:rules`, which starts
 * the Firestore emulator (needs Java 21+) and loads ./firestore.rules.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';

let env: RulesTestEnvironment;

const ALICE = 'alice';
const BOB = 'bob';

const plant = (id: string) => ({
  id,
  species: 'Monstera deliciosa',
  commonName: 'Swiss Cheese Plant',
  image: 'data:image/jpeg;base64,/9j/fake',
  addedAt: 1700000000000,
  location: 'indoor',
  healthStatus: { status: 'healthy', assessment: 'Fine', issues: [] },
  careSchedule: { watering: { frequency: 'Weekly', lastWatered: 0, nextWatered: 0 }, sunlight: 'Bright' },
  history: [],
  growthLog: [],
});

const db = (uid: string | null) =>
  (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-plant-patrol',
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

beforeEach(async () => {
  await env.clearFirestore();
  // Seed one plant for each user, bypassing the rules.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users/alice/plants/p1'), plant('p1'));
    await setDoc(doc(ctx.firestore(), 'users/bob/plants/p2'), plant('p2'));
    await setDoc(doc(ctx.firestore(), 'users/alice'), { note: 'parent doc' });
  });
});

afterAll(async () => {
  await env?.cleanup();
});

describe('owner access to their own plants', () => {
  it('can read a plant', async () => {
    await assertSucceeds(getDoc(doc(db(ALICE), 'users/alice/plants/p1')));
  });

  it('can list their plants', async () => {
    await assertSucceeds(getDocs(collection(db(ALICE), 'users/alice/plants')));
  });

  it('can create a plant whose id matches the doc id', async () => {
    await assertSucceeds(setDoc(doc(db(ALICE), 'users/alice/plants/p9'), plant('p9')));
  });

  it('can update a plant', async () => {
    await assertSucceeds(updateDoc(doc(db(ALICE), 'users/alice/plants/p1'), { commonName: 'Monty' }));
  });

  it('can overwrite a plant with setDoc (how the app syncs)', async () => {
    await assertSucceeds(setDoc(doc(db(ALICE), 'users/alice/plants/p1'), { ...plant('p1'), commonName: 'Monty' }));
  });

  it('can delete a plant', async () => {
    await assertSucceeds(deleteDoc(doc(db(ALICE), 'users/alice/plants/p1')));
  });

  it('cannot create a plant whose id does not match the doc id', async () => {
    await assertFails(setDoc(doc(db(ALICE), 'users/alice/plants/p9'), plant('something-else')));
  });

  it('cannot change a plant id on update', async () => {
    await assertFails(updateDoc(doc(db(ALICE), 'users/alice/plants/p1'), { id: 'p2' }));
  });
});

describe('another signed-in user', () => {
  it('cannot read someone else\'s plant', async () => {
    await assertFails(getDoc(doc(db(BOB), 'users/alice/plants/p1')));
  });

  it('cannot list someone else\'s plants', async () => {
    await assertFails(getDocs(collection(db(BOB), 'users/alice/plants')));
  });

  it('cannot create a plant in someone else\'s garden', async () => {
    await assertFails(setDoc(doc(db(BOB), 'users/alice/plants/p9'), plant('p9')));
  });

  it('cannot update someone else\'s plant', async () => {
    await assertFails(updateDoc(doc(db(BOB), 'users/alice/plants/p1'), { commonName: 'Mine now' }));
  });

  it('cannot delete someone else\'s plant', async () => {
    await assertFails(deleteDoc(doc(db(BOB), 'users/alice/plants/p1')));
  });
});

describe('signed-out visitor', () => {
  it('cannot read a plant', async () => {
    await assertFails(getDoc(doc(db(null), 'users/alice/plants/p1')));
  });

  it('cannot list plants', async () => {
    await assertFails(getDocs(collection(db(null), 'users/alice/plants')));
  });

  it('cannot create a plant', async () => {
    await assertFails(setDoc(doc(db(null), 'users/alice/plants/p9'), plant('p9')));
  });

  it('cannot delete a plant', async () => {
    await assertFails(deleteDoc(doc(db(null), 'users/alice/plants/p1')));
  });
});

describe('growth photos subcollection', () => {
  const entry = { id: 'g1', image: 'data:image/jpeg;base64,/9j/fake', timestamp: 1 };

  it('owner can write, read and delete growth entries', async () => {
    await assertSucceeds(setDoc(doc(db(ALICE), 'users/alice/plants/p1/growth/g1'), entry));
    await assertSucceeds(getDoc(doc(db(ALICE), 'users/alice/plants/p1/growth/g1')));
    await assertSucceeds(getDocs(collection(db(ALICE), 'users/alice/plants/p1/growth')));
    await assertSucceeds(deleteDoc(doc(db(ALICE), 'users/alice/plants/p1/growth/g1')));
  });

  it('another user cannot read or write them', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users/alice/plants/p1/growth/g1'), entry);
    });
    await assertFails(getDoc(doc(db(BOB), 'users/alice/plants/p1/growth/g1')));
    await assertFails(getDocs(collection(db(BOB), 'users/alice/plants/p1/growth')));
    await assertFails(setDoc(doc(db(BOB), 'users/alice/plants/p1/growth/g2'), entry));
    await assertFails(deleteDoc(doc(db(BOB), 'users/alice/plants/p1/growth/g1')));
  });

  it('a signed-out visitor cannot read or write them', async () => {
    await assertFails(getDocs(collection(db(null), 'users/alice/plants/p1/growth')));
    await assertFails(setDoc(doc(db(null), 'users/alice/plants/p1/growth/g2'), entry));
  });
});

describe('everything outside users/{uid}/plants is denied', () => {
  it('owner cannot read or write their users/{uid} parent doc', async () => {
    await assertFails(getDoc(doc(db(ALICE), 'users/alice')));
    await assertFails(setDoc(doc(db(ALICE), 'users/alice'), { a: 1 }));
  });

  it('nobody can list the users collection', async () => {
    await assertFails(getDocs(collection(db(ALICE), 'users')));
  });

  it('nobody can write a top-level collection', async () => {
    await assertFails(setDoc(doc(db(ALICE), 'anything/x'), { a: 1 }));
  });

  it('owner cannot write other subcollections under their user', async () => {
    await assertFails(setDoc(doc(db(ALICE), 'users/alice/secrets/x'), { a: 1 }));
  });
});
