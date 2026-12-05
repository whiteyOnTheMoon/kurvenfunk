/**
 * Phase 31 (298–301): legal pages.
 *
 * The texts live in src/content/legal as a small Markdown subset; operator
 * details (name, address, contact) come from LEGAL_* environment variables
 * at request time, so the same image serves DEV, STAGING and PROD and no
 * personal data is committed. A missing value is rendered as a visible
 * "Angabe fehlt" marker and fails `prod-env.mjs check` for PROD.
 *
 * Supported syntax: `## `/`### ` headings, paragraphs, `- ` lists, `**bold**`,
 * `[text](href)` links (relative, https: or mailto: only), `{{field}}`
 * placeholders, a trailing `\` for a line break and `?field ` at the start of
 * a line to show that line only when the (optional) field is set. Anything
 * else is plain text; nothing is ever rendered as HTML.
 */

export const LEGAL_FIELDS = {
  operatorName: { env: 'LEGAL_OPERATOR_NAME', label: 'Name des Betreibers', required: true },
  address: { env: 'LEGAL_ADDRESS', label: 'Anschrift', required: true },
  email: { env: 'LEGAL_EMAIL', label: 'E-Mail-Adresse', required: true },
  phone: { env: 'LEGAL_PHONE', label: 'Telefonnummer', required: false },
  businessPurpose: {
    env: 'LEGAL_BUSINESS_PURPOSE',
    label: 'Unternehmensgegenstand',
    required: false,
    fallback: 'Betrieb einer Online-Plattform mit Nachrichten und Community rund um den Fußball',
  },
  vatId: { env: 'LEGAL_VAT_ID', label: 'UID-Nummer', required: false },
  companyRegister: { env: 'LEGAL_COMPANY_REGISTER', label: 'Firmenbuch', required: false },
  authority: { env: 'LEGAL_AUTHORITY', label: 'Aufsichtsbehörde', required: false },
  hostingProvider: {
    env: 'LEGAL_HOSTING_PROVIDER',
    label: 'Hosting-Anbieter',
    required: true,
  },
  privacyEmail: { env: 'LEGAL_PRIVACY_EMAIL', label: 'Datenschutz-Kontakt', required: false },
} as const;

export type LegalField = keyof typeof LEGAL_FIELDS;
export type LegalValues = Partial<Record<LegalField, string>>;

/** Reads the operator details; empty values count as missing. */
export function legalValues(source: Record<string, string | undefined> = process.env): LegalValues {
  const values: LegalValues = {};
  for (const [field, spec] of Object.entries(LEGAL_FIELDS) as [
    LegalField,
    (typeof LEGAL_FIELDS)[LegalField],
  ][]) {
    const value = source[spec.env]?.trim();
    if (value) values[field] = value;
    else if ('fallback' in spec) values[field] = spec.fallback;
  }
  values.privacyEmail ??= values.email;
  return values;
}

export function missingRequiredFields(values: LegalValues): LegalField[] {
  return (Object.keys(LEGAL_FIELDS) as LegalField[]).filter(
    (field) => LEGAL_FIELDS[field].required && !values[field],
  );
}

export type LegalInline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: LegalInline[] }
  | { type: 'link'; href: string; children: LegalInline[] }
  | { type: 'missing'; label: string }
  | { type: 'br' };

export type LegalBlock =
  | { type: 'h2' | 'h3'; id: string; children: LegalInline[] }
  | { type: 'p'; children: LegalInline[] }
  | { type: 'ul'; items: LegalInline[][] };

export function safeHref(href: string): string | null {
  if (/^\/(?!\/)/.test(href)) return href;
  if (/^mailto:[^\s<>"]+@[^\s<>"]+$/i.test(href)) return href;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' })[c] ?? c)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function plainText(inlines: LegalInline[]): string {
  return inlines
    .map((node) =>
      node.type === 'text'
        ? node.text
        : node.type === 'missing'
          ? node.label
          : node.type === 'br'
            ? ' '
            : plainText(node.children),
    )
    .join('');
}

const INLINE = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|\{\{(\w+)\}\}/g;

export function parseInline(text: string, values: LegalValues): LegalInline[] {
  const out: LegalInline[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ type: 'text', text: text.slice(last, index) });
    last = index + match[0].length;
    const [, bold, linkText, href, field] = match;
    if (bold !== undefined) {
      out.push({ type: 'strong', children: parseInline(bold, values) });
    } else if (linkText !== undefined && href !== undefined) {
      const resolved = safeHref(fill(href, values));
      if (resolved)
        out.push({ type: 'link', href: resolved, children: parseInline(linkText, values) });
      else out.push(...parseInline(linkText, values));
    } else if (field !== undefined) {
      if (!(field in LEGAL_FIELDS)) throw new Error(`LEGAL_UNKNOWN_FIELD ${field}`);
      const value = values[field as LegalField];
      out.push(
        value
          ? { type: 'text', text: value }
          : { type: 'missing', label: LEGAL_FIELDS[field as LegalField].label },
      );
    }
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

/** Replaces placeholders inside a link target (e.g. mailto:{{email}}). */
function fill(href: string, values: LegalValues): string {
  return href.replace(/\{\{(\w+)\}\}/g, (_m, field: string) => values[field as LegalField] ?? '');
}

export function parseLegalDocument(source: string, values: LegalValues): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  const lines = (parts: string[]): LegalInline[] =>
    parts.flatMap((part, index) => {
      const hardBreak = part.endsWith('\\');
      const inline = parseInline(hardBreak ? part.slice(0, -1).trimEnd() : part, values);
      if (index === parts.length - 1) return inline;
      return [
        ...inline,
        hardBreak ? { type: 'br' as const } : { type: 'text' as const, text: ' ' },
      ];
    });
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'p', children: lines(paragraph) });
    if (list.length) blocks.push({ type: 'ul', items: list.map((item) => lines([item])) });
    paragraph = [];
    list = [];
  };
  for (const raw of source.split('\n')) {
    let line = raw.trim();
    const optional = line.match(/^\?(\w+) (.*)$/);
    if (optional) {
      if (!(optional[1]! in LEGAL_FIELDS)) throw new Error(`LEGAL_UNKNOWN_FIELD ${optional[1]}`);
      if (!values[optional[1] as LegalField]) continue;
      line = optional[2]!;
    }
    const heading = line.match(/^(#{2,3}) (.+)$/);
    if (!line) {
      flush();
    } else if (heading) {
      flush();
      const children = parseInline(heading[2]!, values);
      blocks.push({
        type: heading[1] === '##' ? 'h2' : 'h3',
        id: slug(plainText(children)),
        children,
      });
    } else if (line.startsWith('- ')) {
      if (paragraph.length) flush();
      list.push(line.slice(2));
    } else if (list.length && raw.startsWith('  ')) {
      list[list.length - 1] += ' ' + line; // continuation of a list item
    } else {
      if (list.length) flush();
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}
