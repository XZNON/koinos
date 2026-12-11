export type SourceKind =
  'agent_definition' | 'message' | 'decision_revision' | 'task' | 'publication';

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
  inputExchange?: { question: HistoryMessage; answer: HistoryMessage };
  decisions: readonly DecisionHead[];
  /** `released` publications to the audience room, newest first (section 5). */
  publications?: readonly ReleasedPublication[];
  /** Oldest first, trigger excluded. */
  history: readonly HistoryMessage[];
}

/** One rendered piece of a section. A piece with a `src` is a manifest source and passes I-1. */
export interface Item extends Partial<Readability> {
  src?: SourceRef;
  text: string;
  untrusted?: boolean;
}

export interface Section {
  name: string;
  title: string;
  /** Pinned sections are never truncated; overflow fails the run with `context_overflow`. */
  pinned: boolean;
  /** Items are listed newest first, so the budget drops from the end (section 5). */
  newestFirst?: boolean;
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
