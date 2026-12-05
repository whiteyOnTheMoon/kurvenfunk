import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';

import { communityRichtlinien } from '../content/legal/community-richtlinien.ts';
import { datenschutz } from '../content/legal/datenschutz.ts';
import { impressum } from '../content/legal/impressum.ts';
import { nutzungsbedingungen } from '../content/legal/nutzungsbedingungen.ts';
import {
  LEGAL_FIELDS,
  legalValues,
  missingRequiredFields,
  parseInline,
  parseLegalDocument,
  safeHref,
} from './legal.ts';

const DOCUMENTS = { impressum, datenschutz, nutzungsbedingungen, communityRichtlinien };
const FULL_ENV = Object.fromEntries(
  Object.entries(LEGAL_FIELDS).map(([field, spec]) => [spec.env, `Wert ${field}`]),
);
FULL_ENV.LEGAL_EMAIL = 'kontakt@kurvenfunk.example';

function walk(blocks, visit) {
  const inline = (nodes) =>
    nodes.forEach((node) => {
      visit(node);
      if (node.children) inline(node.children);
    });
  for (const block of blocks) {
    if (block.items) block.items.forEach(inline);
    else inline(block.children);
  }
}

test('operator values come from LEGAL_* and empty values count as missing', () => {
  const values = legalValues({
    LEGAL_OPERATOR_NAME: ' Max Muster ',
    LEGAL_EMAIL: 'a@b.example',
    LEGAL_ADDRESS: '',
  });
  assert.equal(values.operatorName, 'Max Muster');
  assert.equal(
    values.privacyEmail,
    'a@b.example',
    'privacy contact falls back to the general address',
  );
  assert.ok(values.businessPurpose, 'business purpose has a default text');
  assert.deepEqual(missingRequiredFields(values), ['address', 'hostingProvider']);
  assert.deepEqual(missingRequiredFields(legalValues(FULL_ENV)), []);
});

test('placeholders, bold, links, optional lines and line breaks', () => {
  const values = { operatorName: 'Kurvenfunk OG', email: 'k@example.at' };
  const blocks = parseLegalDocument(
    '## Kontakt\n**{{operatorName}}**\\\n[{{email}}](mailto:{{email}})\n?phone Tel {{phone}}\n- a\n  b\n- {{address}}',
    values,
  );
  assert.equal(blocks[0].type, 'h2');
  assert.equal(blocks[0].id, 'kontakt');
  assert.deepEqual(blocks[1].children, [
    { type: 'strong', children: [{ type: 'text', text: 'Kurvenfunk OG' }] },
    { type: 'br' },
    {
      type: 'link',
      href: 'mailto:k@example.at',
      children: [{ type: 'text', text: 'k@example.at' }],
    },
  ]);
  assert.deepEqual(blocks[2].items[0], [{ type: 'text', text: 'a b' }]);
  assert.deepEqual(blocks[2].items[1], [{ type: 'missing', label: 'Anschrift' }]);
});

test('only relative, https and mailto links are rendered as links', () => {
  assert.equal(safeHref('/impressum'), '/impressum');
  assert.equal(safeHref('https://www.dsb.gv.at'), 'https://www.dsb.gv.at/');
  assert.equal(safeHref('mailto:a@b.at'), 'mailto:a@b.at');
  for (const bad of [
    'javascript:alert(1)',
    '//evil.example',
    'http://x.example',
    'data:text/html,x',
    'mailto:',
  ]) {
    assert.equal(safeHref(bad), null, bad);
  }
  assert.deepEqual(parseInline('[klick](javascript:alert(1))', {}), [
    { type: 'text', text: 'klick' },
    { type: 'text', text: ')' },
  ]);
});

test('unknown placeholders are a programming error', () => {
  assert.throws(() => parseInline('{{nope}}', {}), /LEGAL_UNKNOWN_FIELD/);
  assert.throws(() => parseLegalDocument('?nope text', {}), /LEGAL_UNKNOWN_FIELD/);
});

for (const [name, document] of Object.entries(DOCUMENTS)) {
  test(`${name}: complete with all operator details, internal links exist`, () => {
    assert.ok(
      document.title && document.description && /^\d{4}-\d{2}-\d{2}$/.test(document.updated),
    );
    const blocks = parseLegalDocument(document.source, legalValues(FULL_ENV));
    assert.ok(blocks.filter((b) => b.type === 'h2').length >= 3);
    const ids = blocks.filter((b) => b.id).map((b) => b.id);
    assert.equal(new Set(ids).size, ids.length, 'heading anchors are unique');
    walk(blocks, (node) => {
      assert.notEqual(node.type, 'missing', `${name}: missing ${node.label}`);
      if (node.type === 'text')
        assert.doesNotMatch(node.text, /\{\{|\*\*|\]\(/, `${name}: unparsed syntax`);
      if (node.type === 'link' && node.href.startsWith('/')) {
        const route = new URL(`../app${node.href}/page.tsx`, import.meta.url);
        assert.ok(existsSync(route), `${name}: link to missing page ${node.href}`);
      }
    });
  });
}

test('without operator details the required fields are visibly marked', () => {
  const missing = new Set();
  for (const document of Object.values(DOCUMENTS)) {
    walk(parseLegalDocument(document.source, legalValues({})), (node) => {
      if (node.type === 'missing') missing.add(node.label);
    });
  }
  for (const field of ['operatorName', 'address', 'email', 'hostingProvider']) {
    assert.ok(missing.has(LEGAL_FIELDS[field].label), field);
  }
});
