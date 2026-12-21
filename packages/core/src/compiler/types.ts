export type SourceKind =
  'agent_definition' | 'message' | 'decision_revision' | 'task' | 'publication' | 'artifact';

export interface SourceRef {
  kind: SourceKind;
  id: string;
  revision: number;
}

/** Who may read a source, and whether it is a release record covering the audience (I-1). */
export interface Readability {
  /** Principals who may read the source now. */
  readers: ReadonlySet<string>;
  /** A release record (house-scope decision, released publication) that covers the audience room. */
  releaseCoversAudience?: boolean;
}

export interface HistoryMessage extends Readability {
  id: string;
  authorName: string;
  authorKind: 'user' | 'agent' | 'external_agent' | 'system';
  body: string;
  /** The message has its own reply request for this agent: it is answered in a separate run. */
  answeredSeparately?: boolean;
}

export interface DecisionHead extends Readability {
  revisionId: string;
  revNo: number;
  key: string;
  value: string;
  rationale: string;
}

export interface TaskFrame extends Readability {
  id: string;
  kind: string;
  title: string;
  brief: string;
  expectedResult: string;
  completionRequires: readonly string[];
}

/** A task shown to a run: a task of the audience room (reply run) or a parent, dependency or child (attempt run). */
export interface TaskSummary extends Readability {
  id: string;
  /** `task.version`: the revision of the manifest source. */
  version: number;
  kind: string;
  title: string;
  status: string;
  assigneeName: string | null;
  outcome: string | null;
  /** The parent's brief (attempt runs only); the text is cut by the section. */
  brief?: string;
  /** Result summary and details, uncut; null while the task has no result. */
  result: string | null;
}

/** A draft of the audience room as a reply run sees it: its head revision at compile time (section 4c). */
export interface DraftSummary extends Readability {
  id: string;
  title: string;
  /** `artifact.head_rev_no`: the revision of the manifest source. */
  headRevNo: number;
  stale: boolean;
  authorName: string;
  /** The head's text, uncut; the section cuts it. */
  body: string;
  /** Publications cited by any revision of the draft: they join the run's effective cites (INV-14). */
  cites: readonly string[];
}

/** The tasks around an attempt run's task (08 section 2, section 4). */
export interface RelatedTasks {
  parent?: TaskSummary;
  dependencies: readonly TaskSummary[];
  children: readonly TaskSummary[];
}

/** A released answer addressed to the audience room (section 5). A release record covers the audience (I-1). */
export interface ReleasedPublication extends Readability {
  id: string;
  sourceRoomName: string;
  body: string;
}

/** Everything the compiler reads, loaded by the caller; `compile` does no I/O. */
export interface CompileSnapshot {
  /** Every principal who can read the audience room, plus the run's agent and acting-for person. */
  audiencePrincipalIds: readonly string[];
  tokenBudget: number;
  definition: {
    id: string;
    version: number;
    systemPrompt: string;
    direction: string;
    /** "Duty (written by <creator>)" or "Duty (from template <key>)" (08 section 2, section 1). */
    dutyHeading: string;
  };
  actingFor: { id: string; displayName: string };
  readOnly: boolean;
  toolGrant: readonly string[];
  /** The message that activated the run; its room is the audience room (or the Home). */
  /** The message that activated a reply run; null for an attempt run, whose trigger is the task. */
  trigger: HistoryMessage | null;
  /** The task an attempt run works on (05 Run, 08 §2 frame). */
  task?: TaskFrame;
  /** A woken attempt run: the question the task waited on and the person's answer (R3). */
  /** An attempt run's last checkpoint (copied from the previous attempt, with a restart direction in `notes`) and how that attempt ended (08 §2 section 4). */
  checkpoint?: { attemptNo: number; lines: readonly string[]; readers: ReadonlySet<string> };
  /** The 10 most recently changed `work`/`verify` tasks whose output room is the audience room (reply runs, section 5b). */
  roomTasks?: readonly TaskSummary[];
  /** The 10 most recently changed drafts of the audience room (reply runs, section 4c). */
  roomDrafts?: readonly DraftSummary[];
  /** Parent, dependencies and children of an attempt run's task (section 4); droppable as a whole when pinned content overflows. */
  related?: RelatedTasks;
  inputExchange?: { question: HistoryMessage; answer: HistoryMessage };
  decisions: readonly DecisionHead[];
  /** `released` publications to the audience room, newest first (section 5). */
  publications?: readonly ReleasedPublication[];
  /** The message the trigger replies to (its direct parent); it is placed in the frame only. */
  triggerParent?: HistoryMessage | null;
  /** The trigger's thread before the question, root first; trigger and parent excluded. */
  thread?: readonly HistoryMessage[];
  /** Room messages with a lower `seq` than the trigger, oldest first (all messages when there is no trigger). */
  history: readonly HistoryMessage[];
  /** Room messages with a higher `seq` than the trigger, oldest first (reply runs only). */
  historyAfter?: readonly HistoryMessage[];
}

/** One rendered piece of a section. A piece with a `src` is a manifest source and passes I-1. */
export interface Item extends Partial<Readability> {
  src?: SourceRef;
  /** Publications this item's text may carry: kept items add them to the run's effective publications. */
  cites?: readonly string[];
  text: string;
  /** Koinos' own words, rendered between the header and the text and never inside `<untrusted>`. */
  label?: string;
  untrusted?: boolean;
}

export interface Section {
  name: string;
  title: string;
  /** Pinned sections are never truncated; overflow fails the run with `context_overflow`. */
  pinned: boolean;
  /** Items are listed newest first, so the budget drops from the end (section 5). */
  newestFirst?: boolean;
  /** Order in which unpinned sections claim budget (lower first); defaults to the section's position. Output order is unchanged. */
  budgetRank?: number;
  build(snapshot: CompileSnapshot): Item[];
}

export interface ManifestSource extends SourceRef {
  reason: string;
}

export type CompileResult =
  | {
      ok: true;
      context: string;
      digest: Buffer;
      sources: ManifestSource[];
      decisionRevisionIds: string[];
      publicationIds: string[];
      tokenBudget: number;
    }
  | { ok: false; error: 'context_overflow' };
