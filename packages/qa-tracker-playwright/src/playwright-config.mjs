// Sin importar Playwright y sin await de nivel superior: debe poder cargarse con require()
// desde un playwright.config.ts de un proyecto CommonJS.
const declaresJson = reporter => reporter.some(entry => (Array.isArray(entry) ? entry[0] : entry) === 'json');

export function withQaTracker(config, env = process.env) {
  const capture = env.QA_TRACKER_CAPTURE_ALL === 'true';
  const jsonFile = env.QA_TRACKER_JSON_REPORT;
  let result = config;
  if (capture) {
    result = { ...result, use: { ...result.use, screenshot: 'on' } };
    if (Array.isArray(result.projects)) {
      result.projects = result.projects.map(project => ({ ...project, use: { ...project.use, screenshot: 'on' } }));
    }
  }
  if (jsonFile) {
    const declared = config.reporter;
    const reporter = declared === undefined ? [[env.CI ? 'dot' : 'list']] : typeof declared === 'string' ? [[declared]] : declared;
    if (Array.isArray(reporter) && !declaresJson(reporter)) {
      result = { ...result, reporter: [...reporter, ['json', { outputFile: jsonFile }]] };
    }
  }
  return result;
}
