const parse = value => /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?/.exec(String(value).trim());

/** ¿`version` cumple `minimum` (x.y.z)? Una versión preliminar de la misma x.y.z es anterior; no parseable devuelve false. */
export function meetsMinimumVersion(version, minimum) {
  const actual = parse(version);
  const required = parse(minimum);
  if (!actual || !required) return false;
  for (let index = 1; index <= 3; index++) {
    const difference = Number(actual[index]) - Number(required[index]);
    if (difference !== 0) return difference > 0;
  }
  return !actual[4] || Boolean(required[4]);
}
