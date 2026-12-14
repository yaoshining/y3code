/** Default production homes. Keep legacy state in place; never move or merge it at startup. */
export function y3HomeCandidates(home: string, join: (head: string, ...tail: string[]) => string) {
  const branded = join(home, ".y3code");
  const legacy = join(home, ".t3");
  return {
    branded,
    legacy,
    legacyStatePaths: [join(legacy, "userdata"), join(legacy, "scratch")],
  };
}

export function resolveDefaultY3Home(
  home: string,
  join: (head: string, ...tail: string[]) => string,
  exists: (path: string) => boolean,
): string {
  const { branded, legacy, legacyStatePaths } = y3HomeCandidates(home, join);
  return !exists(branded) && legacyStatePaths.some(exists) ? legacy : branded;
}
