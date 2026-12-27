function modeMatcher(filter: string): (value: string) => boolean {
  const separator = filter.indexOf(":");
  const mode = separator < 0 ? filter : filter.slice(0, separator);
  const values = new Set(
    separator < 0 ? [] : filter.slice(separator + 1).split(","),
  );
  switch (mode) {
    case "is":
      return (value) => values.has(value);
    case "is_not":
      return (value) => !values.has(value);
    case "is_empty":
      return () => false;
    default:
      return () => true;
  }
}

/**
 * Whether a row passes every filter a table sends on one select column, each
 * `<mode>:<value>[,<value>]`: a tab and the column's own menu send one each.
 * Every row has a value, so "is empty" keeps none and "is not empty" all; an
 * unknown mode filters nothing.
 */
export function selectMatcher(
  filters: readonly string[] = [],
): (value: string) => boolean {
  const matchers = filters.map(modeMatcher);
  return (value) => matchers.every((matches) => matches(value));
}
