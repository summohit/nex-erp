/**
 * One row in "My Tasks", whatever it actually is underneath.
 *
 * Project work and pre-sales work are two different models with two different
 * vocabularies — one has a priority and a board column, the other has a
 * scheduled instant and an hours budget. Normalising them here rather than in
 * the template means the frontend renders one table instead of branching on
 * source in every cell.
 */
export type TaskSource = 'PROJECT' | 'GENERAL' | 'PRE_SALES';

/** The normalised status ladder. `rawStatus` keeps the source's own word. */
export type NormalisedStatus =
  | 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'BLOCKED' | 'DONE' | 'CANCELLED';

export interface TaskPerson {
  id: number;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
}

export interface MyTaskDto {
  source: TaskSource;
  /** The id in its own table — meaningless without `source`. */
  id: number;
  /** "NEX-12" for an issue, "PS-45" synthesised for a pre-sales task. */
  refKey: string;
  title: string;
  status: NormalisedStatus;
  /** The source's own status word, so the badge reads "On Hold", not "Blocked". */
  rawStatus: string;
  /** Null for pre-sales, which has no priority — not defaulted to MEDIUM,
   *  because inventing a priority is worse than admitting there isn't one. */
  priority: string | null;
  taskType: string | null;
  /** Project key, e.g. CES/0925/07. Null on a general or deal task. */
  projectCode?: string | null;
  /** The milestone this task delivers, when it has one (§15). */
  milestone?: { id: number; name: string } | null;
  startDate: Date | null;
  dueDate: Date | null;
  estimatedHours: number | null;
  /** Total minutes logged on this task. */
  loggedMinutes?: number;
  /** Number of files attached to this task as evidence. */
  evidenceCount?: number;
  /** Where the task is carried out, as "City, State". Null when none is set. */
  location?: string | null;
  /** Location-wise progress, on a task carried out at several locations. */
  locations?: import('../../projects/task-locations/location-rules').LocationProgress | null;
  /** When the work was raised — My Tasks sorts newest-first on this. */
  createdAt: Date | null;
  /** When it was marked done (null while open). Feeds the Tasks page date filter. */
  completedAt?: Date | null;
  /**
   * §PB8: where this task stands in approval, when it needed any.
   *
   * Null for the overwhelming majority — a general task, a lead task, and
   * anything raised by somebody whose tasks do not need approving. The list
   * has to carry it so a manager can see their own task is not work yet.
   */
  approvalState?: string | null;
  approvalRejectionReason?: string | null;
  /**
   * The id of the project the issue lives in, even when the row presents as
   * GENERAL (system project). Null on a pre-sales task. This is what the
   * row's status dropdown and its socket room key off.
   */
  projectId: number | null;
  assignees: TaskPerson[];
  parent: { kind: 'PROJECT' | 'GENERAL' | 'LEAD'; id: number; name: string } | null;
  /** Open blockers only. Informational — nothing is prevented by this. */
  blockedBy: { id: number; refKey: string; title: string }[];
  isOverdue: boolean;
  /**
   * Where clicking this row should go, decided server-side so the frontend
   * does not re-derive routing rules per source.
   */
  link: { route: string; queryParams: Record<string, string> };
  /**
   * Pre-sales only. A pre-sales task is now created and driven from My Tasks
   * rather than from the deal page, so the row carries everything those
   * actions need — the lead it hangs off, the raw schedule and duration the
   * edit form reopens with, and what this caller is allowed to do.
   *
   * The flags are for rendering buttons. Every one of them is re-checked by
   * CrmService before it writes.
   */
  preSales?: {
    leadId: number;
    assignedToId: number | null;
    assignedById: number | null;
    description: string | null;
    scheduledAt: Date | null;
    estimatedMinutes: number | null;
    canChangeStatus: boolean;
    canManage: boolean;
  };
}
