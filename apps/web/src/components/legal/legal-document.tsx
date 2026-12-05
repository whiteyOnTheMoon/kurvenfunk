import type { ReactNode } from 'react';

import { legalValues, parseLegalDocument, type LegalInline } from '../../lib/legal';
import styles from './legal-document.module.css';

export type LegalDocumentContent = {
  title: string;
  description: string;
  /** ISO date of the current version, shown as "Stand". */
  updated: string;
  source: string;
};

function renderInline(nodes: LegalInline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return node.text;
      case 'strong':
        return <strong key={index}>{renderInline(node.children)}</strong>;
      case 'link':
        return (
          <a key={index} href={node.href}>
            {renderInline(node.children)}
          </a>
        );
      case 'br':
        return <br key={index} />;
      case 'missing':
        return (
          <mark key={index} className={styles.missing}>
            [Angabe fehlt: {node.label}]
          </mark>
        );
    }
  });
}

/** Server component: renders a legal text with the operator details of this environment. */
export function LegalDocument({ content }: { content: LegalDocumentContent }) {
  const blocks = parseLegalDocument(content.source, legalValues());
  const updated = new Date(content.updated + 'T00:00:00Z').toLocaleDateString('de-AT', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  return (
    <article className={styles.document}>
      <header className={styles.header}>
        <h1>{content.title}</h1>
        <p className={styles.updated}>Stand: {updated}</p>
      </header>
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'h2':
            return (
              <h2 key={index} id={block.id}>
                {renderInline(block.children)}
              </h2>
            );
          case 'h3':
            return (
              <h3 key={index} id={block.id}>
                {renderInline(block.children)}
              </h3>
            );
          case 'p':
            return <p key={index}>{renderInline(block.children)}</p>;
          case 'ul':
            return (
              <ul key={index}>
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>{renderInline(item)}</li>
                ))}
              </ul>
            );
        }
      })}
    </article>
  );
}
