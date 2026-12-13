/** Game state is plain JSON, so a JSON round-trip is a faithful deep copy in any runtime. */
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
