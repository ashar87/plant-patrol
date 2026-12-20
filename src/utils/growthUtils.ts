import type { GrowthMilestone } from '../types';

/**
 * Picks the earlier photos a new growth photo should be compared against.
 * The plant's original photo counts as the first entry in its history.
 * Returns at most `max` images, oldest first, so the latest earlier photo
 * sits right before the new one when /api/growth labels them.
 */
export function selectPastGrowthImages(
  plantImage: string | undefined,
  growthLog: GrowthMilestone[],
  max = 3,
): string[] {
  if (max <= 0) return [];
  const history = [...growthLog]
    .filter((m) => Boolean(m.image))
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((m) => m.image);
  const all = plantImage ? [plantImage, ...history] : history;
  return all.slice(-max);
}
