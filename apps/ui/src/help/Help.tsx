import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { Badge, Button, Card, cx, Input } from '../ui/index.js';
import './help.css';
import {
  flowStrip,
  groupTitles,
  topicBySlug,
  topics,
  type Topic,
  type TopicGroup,
} from './content.js';
import { glossary } from './glossary.js';
import { searchHelp } from './search.js';
import { useTour } from './TourProvider.js';

const GROUPS: TopicGroup[] = ['start', 'ideas', 'guides'];

const navItem = ({ isActive }: { isActive: boolean }) =>
  cx(
    'block rounded-control px-2 py-1.5 text-sm transition-[background-color,color] duration-100 ease-out',
    isActive
      ? 'bg-accent-soft font-medium text-accent-ink'
      : 'text-ink hover:bg-line hover:text-ink-strong',
  );

/** `/help` and `/help/:topic`: static content written from docs/spec, searched on the client. */
export function Help() {
  const { topic: slug } = useParams();
  const [query, setQuery] = useState('');
  const [topicsOpen, setTopicsOpen] = useState(false);
  const tour = useTour();
  const searching = query.trim() !== '';
  const hits = searchHelp(query);

  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <aside className="shrink-0 border-b border-line bg-sidebar p-3 md:w-64 md:border-r md:border-b-0">
        <label className="relative block">
          <span className="sr-only">Search help</span>
          <Search
            aria-hidden
            size={16}
            strokeWidth={1.5}
            absoluteStrokeWidth
            className="pointer-events-none absolute top-3 left-2.5 text-ink-muted"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search help"
            className="pl-8"
          />
        </label>
        <button
          type="button"
          aria-expanded={topicsOpen}
          aria-controls="help-topics"
          onClick={() => setTopicsOpen((open) => !open)}
          className="mt-2 flex h-8 w-full items-center justify-between rounded-control px-2 text-sm font-medium text-ink-strong hover:bg-line md:hidden"
        >
          Topics
          <ChevronDown
            aria-hidden
            size={16}
            strokeWidth={1.5}
            absoluteStrokeWidth
            className={cx(
              'motion-safe:transition-[rotate] motion-safe:duration-150',
              topicsOpen && 'rotate-180',
            )}
          />
        </button>
        <nav
          id="help-topics"
          aria-label="Help topics"
          onClick={() => setTopicsOpen(false)}
          className={cx('mt-3 flex-col gap-3 md:flex', topicsOpen ? 'flex' : 'hidden')}
        >
          {GROUPS.map((group) => (
            <div key={group}>
              <p className="mb-1 px-2 text-xs font-medium tracking-wide text-ink-muted uppercase">
                {groupTitles[group]}
              </p>
              {topics
                .filter((topic) => topic.group === group)
                .map((topic) => (
                  <NavLink
                    key={topic.slug}
                    to={topic.slug === 'overview' ? '/help' : `/help/${topic.slug}`}
                    end
                    className={navItem}
                  >
                    {topic.title}
                  </NavLink>
                ))}
              {group === 'guides' && (
                <NavLink to="/help/glossary" className={navItem}>
                  Glossary
                </NavLink>
              )}
            </div>
          ))}
        </nav>
      </aside>
      <div className="help-reading min-w-0 flex-1 p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="page-title text-ink-strong">Help</h1>
          <Button variant="primary" size="sm" onClick={tour.start}>
            Start the tour
          </Button>
        </div>
        {searching ? (
          <Results hits={hits} query={query} />
        ) : slug === 'glossary' ? (
          <Glossary />
        ) : (
          <TopicView topic={topicBySlug(slug ?? 'overview')} />
        )}
      </div>
    </div>
  );
}

function TopicView({ topic }: { topic: Topic | undefined }) {
  if (!topic) {
    return (
      <Card className="p-4">
        <h2 className="text-sm font-semibold text-ink-strong">No such help topic</h2>
        <Link to="/help" className="mt-1 inline-block text-sm text-accent-ink underline">
          Back to the overview
        </Link>
      </Card>
    );
  }
  return (
    <article className="max-w-2xl rounded-container border border-transparent bg-surface p-6 shadow-border">
      <h2 className="text-base font-semibold text-ink-strong">{topic.title}</h2>
      {topic.group === 'guides' && <Badge className="mt-1">Guide</Badge>}
      <div className="mt-3 space-y-4 text-[15px] leading-relaxed text-ink">
        {topic.body.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
        {topic.steps && (
          <ol className="list-decimal space-y-2 pl-5">
            {topic.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        )}
      </div>
      {topic.slug === 'overview' && <FlowStrip />}
    </article>
  );
}

/** House → rooms → chat with agents → tasks → drafts → approval → send to Jira. */
function FlowStrip() {
  return (
    <section aria-label="How work flows" className="mt-6">
      <h3 className="mb-2 text-sm font-semibold text-ink-strong">How it works</h3>
      <ol className="flex flex-wrap items-center gap-1.5">
        {flowStrip.map((item, index) => (
          <li key={item.label} className="flex items-center gap-1.5">
            <Link
              to={`/help/${item.topic}`}
              className="rounded-control bg-accent-soft px-2.5 py-1 text-sm font-medium text-accent-ink hover:bg-accent-soft/60"
            >
              {item.label}
            </Link>
            {index < flowStrip.length - 1 && (
              <ChevronRight
                aria-hidden
                size={16}
                strokeWidth={1.5}
                absoluteStrokeWidth
                className="text-ink-muted"
              />
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Glossary() {
  return (
    <section className="max-w-2xl">
      <h2 className="text-base font-semibold text-ink-strong">Glossary</h2>
      <p className="mt-1 text-sm text-ink-muted">
        The names Koinos uses, as defined in the product spec.
      </p>
      <dl className="mt-3 divide-y divide-line">
        {glossary.map((entry) => (
          <div key={entry.term} className="py-2">
            <dt className="text-sm font-medium text-ink-strong">
              {entry.term}
              {entry.code !== '—' && (
                <code className="ml-2 text-xs font-normal text-ink-muted">{entry.code}</code>
              )}
            </dt>
            <dd className="mt-0.5 text-sm text-ink">{entry.definition}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Results({ hits, query }: { hits: ReturnType<typeof searchHelp>; query: string }) {
  const empty = hits.topics.length === 0 && hits.glossary.length === 0;
  return (
    <section aria-label="Search results" className="max-w-2xl">
      <h2 className="text-base font-semibold text-ink-strong">Results for "{query.trim()}"</h2>
      {empty && <p className="mt-2 text-sm text-ink-muted">Nothing in Help matches that.</p>}
      {hits.topics.length > 0 && (
        <ul className="mt-2 divide-y divide-line">
          {hits.topics.map((topic) => (
            <li key={topic.slug} className="py-2">
              <Link
                to={topic.slug === 'overview' ? '/help' : `/help/${topic.slug}`}
                className="text-sm font-medium text-accent-ink underline underline-offset-2"
              >
                {topic.title}
              </Link>
              <p className="text-sm text-ink-muted">{topic.summary}</p>
            </li>
          ))}
        </ul>
      )}
      {hits.glossary.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-semibold text-ink-strong">Glossary</h3>
          <dl className="mt-1 divide-y divide-line">
            {hits.glossary.map((entry) => (
              <div key={entry.term} className="py-2">
                <dt className="text-sm font-medium text-ink-strong">{entry.term}</dt>
                <dd className="text-sm text-ink">{entry.definition}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
}
