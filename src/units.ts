/** Weights logged in a session are always stored in lbs. Exercise and
 *  template defaults are stored in whatever unit they were entered in
 *  (`default_unit`), so convert them before copying them into a session. */
export const LBS_PER_KG = 2.20462;

export function toLbs(weight: number, unit: string): number {
  return unit === "kg" ? Math.round(weight * LBS_PER_KG * 100) / 100 : weight;
}

/** Parses a decimal-pad value. Some locales type "12,5" instead of "12.5". */
export function parseDecimal(text: string): number {
  return parseFloat(text.replace(",", ".")) || 0;
}
