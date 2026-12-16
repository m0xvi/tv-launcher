/** Only submit edited settings so opening an old form does not overwrite unrelated live updates. */
export function changedSettings<T extends object>(candidate: Partial<T>, baseline: Partial<T>): Partial<T> {
  const result: Partial<T> = {};
  for (const key of Object.keys(candidate) as Array<keyof T>) {
    if (JSON.stringify(candidate[key]) !== JSON.stringify(baseline[key])) result[key] = candidate[key];
  }
  return result;
}
