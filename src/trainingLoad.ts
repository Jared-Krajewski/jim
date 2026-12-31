import { localDateString } from "@/src/dates";

/** Sets done on one day. */
export type DailySets = { date: string; sets: number };

export type TrainingLoad = {
  /** Sets in the last 7 days. */
  thisWeek: number;
  /** Average sets per week over the last 4 weeks, this one included. */
  average: number;
  /** thisWeek / average (the acute:chronic workload ratio, ACWR), or null until
   *  there are 3 full weeks of history. */
  ratio: number | null;
};

const WEEKS = 4;
const MIN_WEEKS = 3;

/**
 * Compares this week's training with what's usual lately.
 *
 * The average includes this week. That's the version of the ratio the common
 * 0.8, 1.3 and 1.5 cutoffs belong to. Leaving this week out of the average gives
 * higher ratios, which made normal weeks look like spikes.
 *
 * Load is counted in sets, not minutes: a workout that wasn't ended on time is
 * hours too long, and weight lifted says nothing about bodyweight exercises.
 *
 * `days` must be in date order.
 */
export function getTrainingLoad(
  days: DailySets[],
  today: Date = new Date(),
): TrainingLoad {
  const daysAgo = (n: number) => {
    const date = new Date(today);
    date.setDate(date.getDate() - n);
    return localDateString(date);
  };
  const firstDate = days[0]?.date;

  const weeks: number[] = [];
  for (let week = 0; week < WEEKS; week++) {
    const start = daysAgo(week * 7 + 6);
    const end = daysAgo(week * 7);
    // Only full weeks since the first workout count. A week off after that
    // counts as 0, so time off lowers the average.
    if (week > 0 && (firstDate === undefined || start < firstDate)) break;
    weeks.push(
      days
        .filter((d) => d.date >= start && d.date <= end)
        .reduce((sum, d) => sum + d.sets, 0),
    );
  }

  const average = weeks.reduce((a, b) => a + b, 0) / weeks.length;
  return {
    thisWeek: weeks[0],
    average,
    ratio: weeks.length >= MIN_WEEKS && average > 0 ? weeks[0] / average : null,
  };
}
