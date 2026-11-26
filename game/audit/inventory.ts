// Run from game/: node --import tsx audit/inventory.ts
// Generates inventory and test-reference evidence, not automatic rules verification.
import fs from 'node:fs';
import ts from 'typescript';
import '../src/cards/index';
import { allDefs } from '../src/engine/registry';
import data from '../src/cards/data.json';
import findings from './findings.json';

const locations = new Map<string, string>();
for (const file of fs.readdirSync('src/cards').filter(f => f.endsWith('.ts'))) {
  const ast = ts.createSourceFile(file, fs.readFileSync(`src/cards/${file}`, 'utf8'), ts.ScriptTarget.Latest, true);
  function visit(n: ts.Node) {
    let key: string | undefined;
    if (ts.isCallExpression(n) && ['card', 'tok'].includes(n.expression.getText(ast)) && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) key = n.arguments[0].text;
    if (ts.isPropertyAssignment(n) && n.name.getText(ast) === 'key' && ts.isStringLiteral(n.initializer)) key = n.initializer.text;
    if (key) locations.set(key, `src/cards/${file}:${ast.getLineAndCharacterOfPosition(n.getStart(ast)).line + 1}`);
    ts.forEachChild(n, visit);
  }
  visit(ast);
}
const tests = fs.readdirSync('test').filter(f => f.endsWith('.test.ts')).map(f => ({ file: `test/${f}`, text: fs.readFileSync(`test/${f}`, 'utf8') }));
const defs = allDefs();
const stored = data as Record<string, { text?: string; adventure?: { text: string } }>;
const notes = findings as Record<string, { evidence: string; note: string; remediation?: string; resolution?: string }>;
const rows = defs.map(d => {
  const note = notes[d.key];
  const support = d.token || d.key.startsWith('basic-') || d.key === 'ecl-7b';
  return {
    key: d.key, name: d.name, kind: d.token ? 'token' : d.key.startsWith('basic-') ? 'basic' : d.key === 'ecl-7b' ? 'back-face' : 'card',
    source: locations.get(d.key) ?? (d.key.startsWith('basic-') ? 'src/cards/index.ts:34' : ''),
    status: note?.evidence ?? (support ? 'supporting-definition-reviewed' : 'source-reviewed-no-specific-finding'),
    note: note?.note ?? 'No specific issue recorded in this pass. Not a certification; shared-mechanic risks still apply.',
    remediation: note?.remediation ?? '', resolution: note?.resolution ?? '',
    text: stored[d.key]?.text ?? d.text ?? '', adventureText: stored[d.key]?.adventure?.text ?? '',
    testReferences: tests.filter(t => t.text.includes(`'${d.key}'`) || t.text.includes(`"${d.key}"`)).map(t => t.file).join(';'),
  };
}).sort((a, b) => a.key.localeCompare(b.key));
const missing = Object.keys(stored).filter(k => !defs.some(d => d.key === k));
if (missing.length) throw new Error(`Unregistered stored cards: ${missing.join(', ')}`);
for (const key of Object.keys(notes)) if (!defs.some(d => d.key === key)) throw new Error(`Finding without definition: ${key}`);
const fields = Object.keys(rows[0]) as (keyof typeof rows[number])[];
const csv = (value: string) => `"${value.replaceAll('"', '""')}"`;
fs.writeFileSync('audit/cards.csv', [fields.join(','), ...rows.map(r => fields.map(f => csv(r[f])).join(','))].join('\n') + '\n');
const summary = {
  auditedCommit: '90088d0', reviewedOn: '2026-11-25', registered: rows.length, storedData: Object.keys(stored).length,
  kinds: Object.fromEntries(['card', 'basic', 'token', 'back-face'].map(k => [k, rows.filter(r => r.kind === k).length])),
  remediation: Object.fromEntries(['implemented', 'partial', 'open'].map(status => [status, Object.values(notes).filter(n => n.remediation === status).length])),
  entriesWithNotes: rows.filter(r => notes[r.key]).length,
  regularCardsWithoutLiteralTestReference: rows.filter(r => r.kind === 'card' && !r.testReferences).map(r => r.key),
  missingRegistrations: missing,
};
fs.writeFileSync('audit/summary.json', JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
