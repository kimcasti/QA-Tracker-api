import fs from 'node:fs';
import path from 'node:path';

// Discovery contains only identifiers, never credentials or test parameters.
export default class RunnerReporter {
  onError(error) { console.error(error.message || 'Error al cargar las pruebas.'); }
  onBegin(config, suite) {
    const catalog = suite.allTests().map(test => ({
      reference: path.relative(config.rootDir, test.location.file).replaceAll('\\', '/') + '::' + test.title.trim(),
      file: path.relative(config.rootDir, test.location.file).replaceAll('\\', '/'),
      titles: test.titlePath().slice(3),
      project: test.parent.project().name,
      retries: test.retries,
    }));
    fs.writeFileSync(process.env.QA_RUNNER_CATALOG, JSON.stringify(catalog));
    this.completed = 0;
  }
  onTestEnd() {
    if (process.env.QA_RUNNER_PROGRESS) fs.writeFileSync(process.env.QA_RUNNER_PROGRESS, String(++this.completed));
  }
}
