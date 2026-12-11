import { glossary, type GlossaryEntry } from './glossary.js';
import { topics, type Topic } from './content.js';

export type HelpHits = { topics: Topic[]; glossary: GlossaryEntry[] };

const words = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

const topicText = (topic: Topic) =>
  [topic.title, topic.summary, ...topic.body, ...(topic.steps ?? [])].join(' ').toLowerCase();

const glossaryText = (entry: GlossaryEntry) =>
  `${entry.term} ${entry.code} ${entry.definition}`.toLowerCase();

/** Every word of the query must appear (case-insensitive). An empty query matches everything. */
export function searchHelp(
  query: string,
  source: { topics: readonly Topic[]; glossary: readonly GlossaryEntry[] } = { topics, glossary },
): HelpHits {
  const terms = words(query);
  const matches = (text: string) => terms.every((term) => text.includes(term));
  return {
    topics: source.topics.filter((topic) => matches(topicText(topic))),
    glossary: source.glossary.filter((entry) => matches(glossaryText(entry))),
  };
}
