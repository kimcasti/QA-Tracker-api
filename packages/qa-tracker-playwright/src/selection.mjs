export function selectTests(catalog, references, project = 'chromium') {
  if (!Array.isArray(references) || !references.length || new Set(references).size !== references.length) {
    throw new Error('Seleccion vacia o duplicada.');
  }
  return references.map(reference => {
    const matches = catalog.filter(test => test.reference === reference);
    if (matches.length !== 1) throw new Error('Referencia inexistente o ambigua: ' + reference);
    const test = matches[0];
    // Test-list uses these characters as separators. Reject unrepresentable titles instead of broadening selection.
    if (test.project !== project || test.retries !== 0 || !test.titles.length ||
      [test.file, ...test.titles].some(part => /[\r\n›>]/.test(part) || part.trim() !== part) ||
      test.file.startsWith('/') || test.file.split('/').includes('..')) {
      throw new Error('Test incompatible con ejecucion exacta sin reintentos: ' + reference);
    }
    return test;
  });
}
export function testList(tests, project = 'chromium') {
  return tests.map(test => ['[' + project + ']', test.file, ...test.titles].join(' › ')).join('\n') + '\n';
}
export function assertExactSelection(catalog, references) {
  const actual = catalog.map(test => test.reference).sort();
  const expected = [...references].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Playwright selecciono casos distintos a los solicitados.');
}
