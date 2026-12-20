import { describe, it, expect } from 'vitest';
import { selectPastGrowthImages } from './growthUtils';
import type { GrowthMilestone } from '../types';

const milestone = (id: string, timestamp: number, image = `img-${id}`): GrowthMilestone => ({
  id,
  image,
  timestamp,
  analysis: { status: 'ok', description: '', growthDetected: false },
});

describe('selectPastGrowthImages', () => {
  it('uses the original plant photo when there are no growth photos yet', () => {
    expect(selectPastGrowthImages('original', [])).toEqual(['original']);
  });

  it('returns photos oldest first, with the original photo first', () => {
    // growthLog arrives newest first from Firestore
    const log = [milestone('b', 200), milestone('a', 100)];
    expect(selectPastGrowthImages('original', log)).toEqual(['original', 'img-a', 'img-b']);
  });

  it('keeps only the most recent photos when there are more than the limit', () => {
    const log = [milestone('d', 400), milestone('c', 300), milestone('b', 200), milestone('a', 100)];
    expect(selectPastGrowthImages('original', log)).toEqual(['img-b', 'img-c', 'img-d']);
    expect(selectPastGrowthImages('original', log, 1)).toEqual(['img-d']);
  });

  it('skips missing images and handles no original photo', () => {
    const log = [milestone('b', 200, ''), milestone('a', 100)];
    expect(selectPastGrowthImages(undefined, log)).toEqual(['img-a']);
    expect(selectPastGrowthImages('', [])).toEqual([]);
  });

  it('returns nothing for a non-positive limit', () => {
    expect(selectPastGrowthImages('original', [milestone('a', 100)], 0)).toEqual([]);
  });
});
