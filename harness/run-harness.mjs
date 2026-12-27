// JP-VN Translate · Unified Verification & Evaluation Harness
// Chạy 1 lệnh để kiểm tra đồng bộ: Static Guardrails + AI/Contract Eval Dataset + Unit Tests (+ Spring Boot + Playwright E2E)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runStaticGuardrails } from './gates/static-guardrails.mjs';
import { runEvalDataset } from './evals/runner.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const mode = args.includes('--full') ? 'full' : 'fast';
const strict = args.includes('--strict');
const liveIdx = args.indexOf('--live');
const liveUrl = liveIdx !== -1 && args[liveIdx + 1] ? args[liveIdx + 1].replace(/\/$/, '') : '';

function runStep(label, cmd, cmdArgs, cwd = ROOT) {
  const t0 = Date.now();
  try {
    execFileSync(cmd, cmdArgs, { cwd, stdio: 'pipe', encoding: 'utf8' });
    return { label, passed: true, durationMs: Date.now() - t0, detail: 'OK' };
  } catch (err) {
    const out = String(err.stdout || '') + '\n' + String(err.stderr || err.message || '');
    const tail = out.trim().split('\n').slice(-6).join(' | ');
    return { label, passed: false, durationMs: Date.now() - t0, detail: tail };
  }
}

async function runLiveSmoke(baseUrl) {
  const checks = [];
  const urls = ['/', '/room.html?code=TEST-0001', '/documents.html', '/interpreter.html', '/manifest.json', '/sw.js', '/api/rooms'];
  for (const u of urls) {
    try {
      const r = await fetch(`${baseUrl}${u}`, { signal: AbortSignal.timeout(10000) });
      const secHeaders = u === '/'
        ? {
          nosniff: Boolean(r.headers.get('x-content-type-options')),
          referrerPolicy: Boolean(r.headers.get('referrer-policy')),
          frameOptions: Boolean(r.headers.get('x-frame-options')),
        }
        : undefined;
      checks.push({ url: u, status: r.status, ok: r.ok, secHeaders });
    } catch (e) {
      checks.push({ url: u, status: 0, ok: false, error: String(e?.message || e) });
    }
  }
  return checks;
}

const startedAt = Date.now();
console.log(`\n=============================================================`);
console.log(`  JP-VN TRANSLATE · HARNESS (${mode.toUpperCase()}${strict ? ' · STRICT' : ''})`);
console.log(`=============================================================`);

// Gate 1: Static Architectural & Security Guardrails
const guard = runStaticGuardrails();
const guardBlockingFail = guard.findings.filter((f) => f.severity === 'blocking');
const guardNonBlocking = guard.findings.filter((f) => f.severity !== 'blocking');
console.log(`\n[Gate 1] Static Guardrails: ${guard.checks.filter((c) => c.passed).length}/${guard.checks.length} passed (${guardBlockingFail.length} blocking, ${guardNonBlocking.length} improvement items)`);
for (const c of guard.checks) {
  const tag = c.passed ? 'PASS' : (c.severity === 'blocking' ? 'FAIL' : c.severity.toUpperCase());
  console.log(`  [${tag}] ${c.title} — ${c.detail}`);
}

// Gate 2: AI & Contract Evaluation Dataset (cases.jsonl)
const evals = await runEvalDataset({ experiment: `harness-${mode}` });
console.log(`\n[Gate 2] Eval Dataset (cases.jsonl): ${evals.passed}/${evals.total} passed (${evals.passRate}%)`);
for (const r of evals.results.filter((x) => !x.passed)) {
  console.log(`  [${r.severity.toUpperCase()}] ${r.id} — ${r.reason}`);
}

// Gate 3: Cloudflare Worker Unit Tests
const workerTests = runStep('Worker Unit Tests', process.execPath, ['--test', 'cloudflare-worker/test/worker.test.mjs']);
console.log(`\n[Gate 3] ${workerTests.label}: ${workerTests.passed ? 'PASS' : 'FAIL'} (${workerTests.durationMs}ms)`);
if (!workerTests.passed) console.log(`  ${workerTests.detail}`);

// Gate 4 & 5 (chế độ --full): Spring Boot Gradle Test + Playwright E2E
let springTests = null;
let e2eTests = null;
if (mode === 'full') {
  const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  springTests = runStep('Spring Boot Gradle Test', gradlew, ['test'], ROOT);
  console.log(`\n[Gate 4] ${springTests.label}: ${springTests.passed ? 'PASS' : 'FAIL'} (${springTests.durationMs}ms)`);
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  e2eTests = runStep('Playwright Real-Browser E2E', npmCmd, ['run', 'test:e2e'], path.join(ROOT, 'cloudflare-worker'));
  console.log(`\n[Gate 5] ${e2eTests.label}: ${e2eTests.passed ? 'PASS' : 'FAIL'} (${e2eTests.durationMs}ms)`);
}

// Gate 6 (tùy chọn --live <url>): Kiểm tra production thực tế
let liveSmoke = null;
if (liveUrl) {
  liveSmoke = await runLiveSmoke(liveUrl);
  const okCount = liveSmoke.filter((x) => x.ok).length;
  console.log(`\n[Gate Live] Production Smoke (${liveUrl}): ${okCount}/${liveSmoke.length} endpoints 200 OK`);
  for (const s of liveSmoke) {
    const extra = s.secHeaders ? ` | headers=${JSON.stringify(s.secHeaders)}` : '';
    console.log(`  [${s.ok ? 'OK' : 'FAIL'}] ${s.url} -> HTTP ${s.status}${extra}`);
  }
}

const report = {
  timestamp: new Date().toISOString(),
  mode,
  strict,
  durationMs: Date.now() - startedAt,
  summary: {
    guardrailsPassed: guard.checks.filter((c) => c.passed).length,
    guardrailsTotal: guard.checks.length,
    evalsPassed: evals.passed,
    evalsTotal: evals.total,
    evalsPassRate: evals.passRate,
    workerTestsPassed: workerTests.passed,
    springTestsPassed: springTests ? springTests.passed : null,
    e2eTestsPassed: e2eTests ? e2eTests.passed : null,
  },
  blockingFailures: [
    ...guardBlockingFail,
    ...evals.blockingFailed,
    ...(!workerTests.passed ? [workerTests] : []),
    ...(springTests && !springTests.passed ? [springTests] : []),
    ...(e2eTests && !e2eTests.passed ? [e2eTests] : []),
  ],
  improvementItems: [
    ...guardNonBlocking,
    ...evals.qualityFailed,
  ],
  liveSmoke,
};

const reportsDir = path.join(ROOT, 'harness', 'reports');
fs.mkdirSync(reportsDir, { recursive: true });
const latestPath = path.join(reportsDir, 'latest.json');
fs.writeFileSync(latestPath, JSON.stringify(report, null, 2));

console.log(`\n-------------------------------------------------------------`);
console.log(`Total Duration : ${report.durationMs}ms`);
console.log(`Blocking Fails : ${report.blockingFailures.length}`);
console.log(`Improvement Gap: ${report.improvementItems.length} items`);
console.log(`Report Saved   : harness/reports/latest.json`);
console.log(`-------------------------------------------------------------\n`);

const failed = report.blockingFailures.length > 0 || (strict && report.improvementItems.length > 0);
process.exit(failed ? 1 : 0);
