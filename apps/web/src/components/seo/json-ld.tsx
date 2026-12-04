import { serializeJsonLd } from '../../lib/seo';

type JsonLdNode = Record<string, unknown>;

/** Renders schema.org data (287). Content is escaped by serializeJsonLd. */
export function JsonLd({ data }: { data: JsonLdNode | JsonLdNode[] }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
