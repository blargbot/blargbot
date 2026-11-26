import fs from 'node:fs';
import { stdout } from 'node:process';
import { run } from 'node:test';
import { dot, lcov, spec } from 'node:test/reporters';

globalThis.fetch = () => {
    throw new Error('Do not use global fetch in tests, it should be mocked out.');
};

const coverage = process.argv.includes('--coverage');
const noDot = process.argv.includes('--spec');
const results = run({
    files: [`${import.meta.dirname}/test/index.test.js`],
    coverage,
    coverageIncludeGlobs: [
        `${import.meta.dirname}/src/**/*.js`
    ],
    coverageExcludeGlobs: [
        `${import.meta.dirname}/**/*.test.js`
    ],
    lineCoverage: 90,
    branchCoverage: 90,
    functionCoverage: 90
});

results.compose(coverage || noDot ? spec : dot).pipe(stdout);
if (coverage) {
    const reportDir = `${import.meta.dirname}/test-results`;
    if (!fs.existsSync(reportDir))
        fs.mkdirSync(reportDir, { recursive: true });
    results.compose(lcov).pipe(fs.createWriteStream(`${reportDir}/lcov.info`));
}

await new Promise((res, rej) => {
    results.on('close', res);
    results.on('error', rej);
});
