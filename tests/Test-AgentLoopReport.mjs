import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

// Minimal DOM for this standalone report. The production parser and renderer
// run unchanged; no browser install or JavaScript packages are needed in CI.
class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attributes = new Map();
    this.className = '';
    this.value = '';
  }
  get textContent() {
    return this.children.map(child => child instanceof Element ? child.textContent : child).join('');
  }
  set textContent(value) { this.children = [String(value)]; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  addEventListener() {}
  get hidden() { return this.attributes.has('hidden'); }
  set hidden(value) {
    if (value) this.setAttribute('hidden', '');
    else this.attributes.delete('hidden');
  }
}

function renderScenario(sessions) {
  const scratch = mkdtempSync(join(tmpdir(), 'agent-loop-report-'));
  try {
    const logPath = join(scratch, 'scenario.jsonl');
    const outPath = join(scratch, 'report.html');
    const runId = 'synthetic';
    const lines = [
      { type: 'loop-start', runId, project: 'Synthetic fixture' },
      ...sessions.map((record, i) => ({ type: 'session', runId, session: i + 1, outcome: 'finished', ...record })),
      { type: 'loop-end', runId, stopReason: 'finished' }
    ];
    writeFileSync(logPath, lines.map(entry => JSON.stringify(entry)).join('\n'));
    const generator = fileURLToPath(new URL('../New-AgentLoopReport.ps1', import.meta.url));
    execFileSync('pwsh', ['-NoProfile', '-File', generator, '-LogPath', logPath, '-OutPath', outPath], { timeout: 30_000 });
    const html = readFileSync(outPath, 'utf8');
    const embedded = html.match(/<script id="log-data"[^>]*>([\s\S]*?)<\/script>/);
    const script = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(embedded && script, 'standalone report must have embedded records and executable renderer');

    const selectors = ['#log-data', '#file', '#run', '#expand', '#empty', '#report', '#handoffs',
      '#source', '#kpis', '#summaries', '#sessions tbody'];
    const nodes = new Map(selectors.map(selector => [selector, new Element(selector)]));
    nodes.get('#log-data').textContent = embedded[1];
    runInNewContext(script[1], {
      Node: Element,
      document: {
        createElement: tag => new Element(tag),
        querySelector: selector => nodes.get(selector),
        addEventListener() {}
      }
    }, { timeout: 3000 });
    assert.equal(nodes.get('#report').hidden, false);
    const rows = nodes.get('#sessions tbody').children;
    const sessionRows = rows.filter(row => row.className === 'sess');
    const details = rows.filter(row => row.className === 'detail');
    assert.equal(sessionRows.length, sessions.length);
    assert.equal(details.length, sessions.length);
    return { sessionRows, details };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const fail = { pass: false, exitCode: 1, command: 'synthetic test' };
const { sessionRows, details } = renderScenario([
  { tests: fail, testFailStreak: 1 },
  { tests: { ...fail, timedOut: true, timeoutSec: 5 }, testFailStreak: 2 },
  { tests: { pass: true, exitCode: 0 }, testFailStreak: 0 },
  { tests: fail }, // Old log: result available but no recorded streak.
  { tests: null, testFailStreak: 0 },
  { tests: fail, testFailStreak: -1 },
  { tests: fail, testFailStreak: '2' }
]);

function testsCell(i) {
  return sessionRows[i].children[6].children.map(child => child instanceof Element ? child.textContent : child);
}
function streakDetail(i) {
  const fields = details[i].children[0].children.find(child => child.tag === 'dl')?.children ?? [];
  const at = fields.findIndex(field => field.tag === 'dt' && field.textContent === 'Test failure streak');
  return at < 0 ? null : fields[at + 1].textContent;
}

test('a growing streak is shown beside the test result and in details', () => {
  assert.deepEqual(testsCell(0), ['fail', '1 in a row']);
  assert.deepEqual(testsCell(1), ['timeout', '2 in a row']);
  assert.equal(streakDetail(0), '1 consecutive test failure');
  assert.equal(streakDetail(1), '2 consecutive test failures');
});

test('a passing test shows the reset in details without a streak badge', () => {
  assert.deepEqual(testsCell(2), ['pass']);
  assert.equal(streakDetail(2), '0 consecutive test failures');
});

test('legacy, no-test and invalid records do not invent a failure streak', () => {
  assert.deepEqual(testsCell(3), ['fail']);
  assert.deepEqual(testsCell(4), ['—']);
  assert.deepEqual(testsCell(5), ['fail']);
  assert.deepEqual(testsCell(6), ['fail']);
  for (const i of [3, 4, 5, 6]) assert.equal(streakDetail(i), null);
});
