/**
 * Run panel for an Epic (WP8).
 *
 * UI Kit only: every visual element comes from `@forge/react`. The panel reads
 * the store through the resolver. Writes are Retry on a failed or blocked
 * step, the lesson operations on the Lessons tab, and Replay / Fork on the
 * Timeline tab. Replay is read-only. Fork creates a new run and does not
 * rewrite the copied prefix.
 *
 * Layout, top to bottom, so the person sees what is happening now first:
 * 1. The goal, the run status, the budget line, and one-line counters.
 * 2. Banners for anything that needs a person: a stopped step, an approval
 *    gate, the lead's pause, or a panel error.
 * 3. Tabs. Run (the plan, the steps, and the Jira changes), Timeline (the
 *    flight recorder, replay, fork, and export), Memory (what this plan
 *    reused and what this run saved), and Lessons.
 *
 * Every sentence a person reads is built in `status.js`, `graph.js`, or the
 * resolver, where unit tests can check it without rendering UI Kit.
 *
 * Polling uses the same `getRunsForIssue` and `getRun` invokes. The wait
 * comes from `nextPollDelayMs` and is rescheduled after every load, so a
 * run that becomes active later starts polling and a finished run stops.
 * Nothing is written back from the poll.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Button,
  ButtonGroup,
  CodeBlock,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Lozenge,
  Range,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  Tooltip,
} from '@forge/react';
import { invoke, router, view } from '@forge/bridge';

import { scrubTo } from '../recorder/timeline.js';
import { graphRowCopy, hasSeveralWaves, layoutDependencyGraph, planRowContext } from './graph.js';
import {
  RUN_CHOICES_MAX,
  eventReadPlan,
  initialPollState,
  nextPollDelayMs,
  pinnedRunAfterPick,
  pollSnapshot,
  pollTimerKey,
  reducePollState,
  runToShow,
  withEventPage,
} from './poll.js';
import {
  appliedMemoryLine,
  awaitingReviewCopy,
  blockedRunCopy,
  budgetBadgeCopy,
  canRetry,
  chaosSummary,
  citationDisplay,
  displayGoal,
  effectMetricsSummary,
  effectRowCopy,
  emptyMemoryCopy,
  emptyRunCopy,
  eventAppearance,
  forkedRunCopy,
  hasChaosActivity,
  hasEffectMetrics,
  lessonDisplayOrder,
  lessonMetaLine,
  lessonStatusLabel,
  memoryLine,
  parseForkStep,
  replayNewerLessonsCopy,
  replaySummaryCopy,
  retryNoticeCopy,
  routingHintCopy,
  runChoiceLabel,
  runProgressCopy,
  runStageCopy,
  runWhy,
  statusLozenge,
  stepLozenge,
  stepWhy,
  subAgentLines,
  workerLabel,
} from './status.js';

/**
 * @param {string} issueKey
 */
function openIssue(issueKey) {
  router.navigate(`/browse/${issueKey}`);
}

/**
 * One status, one lozenge. The label is the status name (`Running`,
 * `Applying`, …) so two states that share a UI Kit colour still read
 * differently. `why` is the short reason from `stepWhy` or `runWhy`.
 * `@forge/react` exports `Tooltip` (`content` is the hover string, one
 * child). The banner already shows the same sentences when the run is
 * blocked, waiting on a gate, or paused for the lead, so the hover is the
 * per-row form, not the only copy. An empty reason is not wrapped: Tooltip
 * requires content.
 *
 * `runStatus` is passed only for step rows, so a step of a plan that is
 * not dispatched yet reads "Not started" (`stepLozenge`).
 *
 * @param {{status?: string, why?: string, runStatus?: string}} props
 */
function StatusLozenge({ status, why, runStatus }) {
  const view = runStatus === undefined ? statusLozenge(status) : stepLozenge(status, runStatus);
  const lozenge = <Lozenge appearance={view.appearance}>{view.label}</Lozenge>;
  if (!why) return lozenge;
  return (
    <Tooltip content={why} position="top">
      {lozenge}
    </Tooltip>
  );
}

/**
 * UI Kit Textfield hands the value either as a string or as an event.
 *
 * @param {unknown} event
 * @returns {string}
 */
function readControlValue(event) {
  if (typeof event === 'string') {
    return event;
  }
  if (typeof event === 'number') {
    return String(event);
  }
  const value = event?.target?.value;
  return value === undefined || value === null ? '' : String(value);
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function readRange(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  const parsed = Number(readControlValue(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * @param {string|undefined} status
 * @returns {'default'|'inprogress'|'moved'|'new'|'removed'|'success'}
 */
function lessonAppearance(status) {
  if (status === 'accepted') {
    return 'success';
  }
  if (status === 'rejected' || status === 'expired') {
    return 'removed';
  }
  if (status === 'proposed') {
    return 'inprogress';
  }
  return 'default';
}

/**
 * A sub-section on a tab: a small heading, an optional one-line
 * explanation, then the content. Keeps every section the same shape so
 * the panel reads as one product.
 *
 * @param {{title: string, intro?: string, children?: any}} props
 */
function Section({ title, intro, children }) {
  return (
    <Stack space="space.100">
      <Heading size="xsmall">{title}</Heading>
      {intro ? <Text>{intro}</Text> : null}
      {children}
    </Stack>
  );
}

/**
 * Blast-radius card. The resolver sends plain strings (`panelModel`).
 * UI Kit has no Table component, so the rows go through DynamicTable and
 * every cell is a Text node, the same way StepTable wraps its cells.
 *
 * While the run is still planning this card is the first thing on the Run
 * tab: it is the preview a person checks before confirming. After
 * dispatch it moves below the steps, where the "When" column shows which
 * changes already happened. The resolver recomputes it. This component
 * does not call Jira.
 *
 * @param {{blast?: {title?: string, appearance?: string, summary?: string, gateNote?: string, head?: object, rows?: object[]}}} props
 */
function BlastRadius({ blast }) {
  if (!blast) {
    return null;
  }
  const rows = (blast.rows || []).map((row) => ({
    key: row.key,
    cells: (row.cells || []).map((cell) => ({
      key: cell.key,
      content: <Text>{cell.content}</Text>,
    })),
  }));
  return (
    <Stack space="space.100">
      <SectionMessage appearance={blast.appearance || 'information'} title={blast.title || 'Blast radius'}>
        <Text>{blast.summary}</Text>
        {blast.gateNote ? <Text>{blast.gateNote}</Text> : null}
      </SectionMessage>
      {rows.length > 0 ? <DynamicTable head={blast.head} rows={rows} /> : null}
    </Stack>
  );
}

/**
 * Lines of a multi-line string, each as its own Text so line breaks
 * survive (UI Kit Text collapses them).
 *
 * @param {string|undefined} text
 * @returns {string[]}
 */
function linesOf(text) {
  return String(text || '').split('\n').map((line) => line.trim()).filter(Boolean);
}

/**
 * Memory tab: the lessons and memories this plan reused (each with the
 * citation the plan stored), then what this run saved for next time.
 *
 * @param {{applied: object[], planCard?: string, memories?: object[]}} props
 */
function MemoryView({ applied, planCard, memories }) {
  const rows = applied || [];
  // Citations name a storage id (`Lesson <memId> (confidence ...)`).
  // `citationDisplay` drops it; the stored text is unchanged.
  const lessonLines = rows
    .filter((item) => item.kind === 'lesson')
    .map((item) => citationDisplay(item.citation || item.how))
    .filter(Boolean);
  const lessons = lessonLines.length > 0 ? lessonLines : linesOf(planCard).map(citationDisplay);
  // Each reused memory by its kind, the step it constrains, and its text
  // (`appliedMemoryLine`), not the stored note with its storage id.
  const memoryLines = rows
    .filter((item) => item.kind !== 'lesson')
    .map((item) => appliedMemoryLine(item))
    .filter(Boolean);
  const saved = memories || [];
  return (
    <Stack space="space.300">
      <Section
        title="Reused by this plan"
        intro="Ticket Conductor checks saved lessons and memories before it plans. Each line says what it reused and how."
      >
        {lessons.length === 0 && memoryLines.length === 0
          ? <Text>This plan did not reuse any lessons or memories.</Text>
          : null}
        {lessons.length > 0 ? (
          <SectionMessage appearance="discovery" title="Lessons that changed this plan">
            {lessons.map((line, index) => <Text key={`lesson-${index}`}>{line}</Text>)}
          </SectionMessage>
        ) : null}
        {memoryLines.map((line, index) => <Text key={`memory-${index}`}>{line}</Text>)}
      </Section>
      <Section
        title="Saved by this run"
        intro="Decisions and facts this run or this Epic left for the next plan."
      >
        {saved.length === 0 ? <Text>{emptyMemoryCopy()}</Text> : (
          <Stack space="space.050">
            {saved.map((memory) => <Text key={memory.memId}>{memoryLine(memory)}</Text>)}
          </Stack>
        )}
      </Section>
    </Stack>
  );
}

/**
 * Lessons tab. Accept and reject are human curation. Upvote and downvote
 * keep a count. Edit writes a new version. Rejected lessons stay listed and
 * are not applied to the next plan.
 *
 * @param {{
 *   lessons: object[],
 *   projectKey: string,
 *   epicKey: string,
 *   onOp: (payload: object) => Promise<void>,
 *   busy: string
 * }} props
 */
function LessonsView({ lessons, projectKey, epicKey, onOp, busy }) {
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState('');
  const [editText, setEditText] = useState('');
  // Proposed, then Accepted, then Expired and Rejected (`lessonDisplayOrder`).
  const rows = lessonDisplayOrder(lessons);

  return (
    <Stack space="space.300">
      <Section
        title="Lessons"
        intro="Lessons are what Ticket Conductor learned from earlier runs. One from a failed or blocked step starts as Proposed. Accept it to let later plans use it. Reject keeps it on record but out of plans. Downvoting an accepted lesson below one vote expires it. Proposed lessons are listed first, then accepted ones, then expired and rejected ones."
      >
        <Textfield
          appearance="standard"
          placeholder="Write a lesson for future plans"
          value={draft}
          onChange={(event) => setDraft(readControlValue(event))}
        />
        <ButtonGroup>
          <Button
            appearance="primary"
            isDisabled={busy === 'add' || draft.trim().length === 0}
            onClick={async () => {
              const result = await onOp({
                op: 'add',
                text: draft.trim(),
                scope: 'project',
                projectKey,
                epicKey,
              });
              if (result && result.ok !== false) {
                setDraft('');
              }
            }}
          >
            Add for this project
          </Button>
          <Button
            isDisabled={busy === 'add' || draft.trim().length === 0}
            onClick={async () => {
              const result = await onOp({
                op: 'add',
                text: draft.trim(),
                scope: 'global',
              });
              if (result && result.ok !== false) {
                setDraft('');
              }
            }}
          >
            Add for all projects
          </Button>
        </ButtonGroup>
      </Section>
      {rows.length === 0 ? (
        <EmptyState
          header="No lessons yet"
          description="When a step fails or is blocked, Ticket Conductor proposes a lesson here. You can also add one above."
        />
      ) : null}
      {rows.map((lesson) => {
        const key = lesson.lessonId;
        return (
          <Stack key={key} space="space.050">
            {/* The lozenge has its own line. Next to a long lesson text in
                one Inline it shrank to "P..", "A.." and "R.." (dress
                rehearsal 2026-12-07, shots 4 and 12). */}
            <Inline>
              <Lozenge appearance={lessonAppearance(lesson.status)}>{lessonStatusLabel(lesson.status)}</Lozenge>
            </Inline>
            <Text>{lesson.summary}</Text>
            <Text>{lessonMetaLine(lesson)}</Text>
            <ButtonGroup>
              <Button
                appearance="primary"
                isDisabled={busy === key || lesson.status === 'accepted'}
                onClick={() => onOp({ op: 'accept', lessonId: key, projectKey: lesson.projectKey || projectKey })}
              >
                Accept
              </Button>
              <Button
                appearance="danger"
                isDisabled={busy === key || lesson.status === 'rejected'}
                onClick={() => onOp({ op: 'reject', lessonId: key, projectKey: lesson.projectKey || projectKey })}
              >
                Reject
              </Button>
              <Button
                isDisabled={busy === key}
                onClick={() => onOp({ op: 'upvote', lessonId: key, projectKey: lesson.projectKey || projectKey })}
              >
                Upvote
              </Button>
              <Button
                isDisabled={busy === key}
                onClick={() => onOp({ op: 'downvote', lessonId: key, projectKey: lesson.projectKey || projectKey })}
              >
                Downvote
              </Button>
              <Button
                appearance="subtle"
                isDisabled={busy === key}
                onClick={() => {
                  setEditingId(key);
                  setEditText(lesson.summary);
                }}
              >
                Edit
              </Button>
            </ButtonGroup>
            {editingId === key ? (
              <Stack space="space.050">
                <Textfield
                  appearance="standard"
                  value={editText}
                  onChange={(event) => setEditText(readControlValue(event))}
                />
                <Button
                  appearance="primary"
                  isDisabled={busy === key || editText.trim().length === 0}
                  onClick={() => onOp({
                    op: 'edit',
                    lessonId: key,
                    projectKey: lesson.projectKey || projectKey,
                    text: editText.trim(),
                  })}
                >
                  Save edit
                </Button>
              </Stack>
            ) : null}
          </Stack>
        );
      })}
    </Stack>
  );
}

/**
 * One row per step. "Retries" is the stored `attempt`, which starts at 0
 * and goes up each time the step is retried (by the watchdog or by Retry
 * step).
 *
 * @param {{run: any, onRetry: (stepId: string) => void, retrying: string}} props
 */
function StepTable({ run, onRetry, retrying }) {
  // `run` is the whole `getRun` payload; the run row is `run.run`.
  const runStatus = run.run?.status || '';
  const rows = (run.steps || []).map((step) => ({
    key: step.stepId,
    cells: [
      { key: 'idx', content: <Text>{step.idx}</Text> },
      { key: 'title', content: <Text>{step.title}</Text> },
      { key: 'type', content: <Text>{workerLabel(step.skill || step.workerType)}</Text> },
      { key: 'status', content: <StatusLozenge status={step.status} why={stepWhy(step, runStatus)} runStatus={runStatus} /> },
      { key: 'attempt', content: <Text>{step.attempt}</Text> },
      {
        key: 'issue',
        content: step.childIssueKey
          ? (
            <Button appearance="subtle" onClick={() => openIssue(step.childIssueKey)}>
              {step.childIssueKey}
            </Button>
          )
          : <Text>Not created yet</Text>,
      },
      {
        key: 'retry',
        content: canRetry(step.status)
          ? (
            <Button
              appearance="warning"
              isDisabled={retrying === step.stepId}
              onClick={() => onRetry(step.stepId)}
            >
              {retrying === step.stepId ? 'Retrying…' : 'Retry step'}
            </Button>
          )
          : <Text></Text>,
      },
    ],
  }));

  return (
    <DynamicTable
      head={{
        cells: [
          { key: 'idx', content: '#' },
          { key: 'title', content: 'Step' },
          { key: 'type', content: 'Type' },
          { key: 'status', content: 'Status' },
          { key: 'attempt', content: 'Retries' },
          { key: 'issue', content: 'Jira issue' },
          { key: 'retry', content: '' },
        ],
      }}
      rows={rows}
    />
  );
}

/**
 * The plan as an indented list. Each row is one step, with its status
 * lozenge and a short hint for its current state. A step that waits on
 * another is indented one level deeper. Row text comes from
 * `graphRowCopy`; the run row and events are the ones `getRun` already
 * returned (`planRowContext`).
 *
 * @param {{steps?: Array<object>, planCard?: string, runStatus?: string, run?: object, events?: Array<object>}} props
 */
function PlanView({ steps, planCard, runStatus, run, events }) {
  const list = Array.isArray(steps) ? steps : [];
  const nodes = layoutDependencyGraph(list);
  const hasSummarize = list.some((step) => step.workerType === 'summarize');
  if (nodes.length === 0) {
    return null;
  }
  const showWave = hasSeveralWaves(nodes);
  const rowContext = planRowContext(nodes, { ...(run || {}), status: runStatus || '' }, events);
  // The layout drops error, attempt, and the lesson citation. The why is
  // computed from the original step so a status change cannot reorder rows.
  const byKey = new Map(list.map((step) => [step.stepId || String(step.idx), step]));
  const lessons = linesOf(planCard).map(citationDisplay);
  return (
    <Section
      title="Plan"
      intro="Each step is a child issue of this Epic. Indented steps wait for the steps they depend on. Hover a status for the reason."
    >
      {nodes.map((node) => {
        const source = byKey.get(node.stepId || String(node.idx));
        const row = graphRowCopy(node, showWave, rowContext);
        return (
          <Inline key={node.stepId || String(node.idx)} space="space.100" alignBlock="center" shouldWrap>
            <Text>{row.label}</Text>
            <StatusLozenge status={node.status} why={stepWhy(source, runStatus || '')} runStatus={runStatus || ''} />
            <Text>{row.after}</Text>
          </Inline>
        );
      })}
      {hasSummarize ? <Text>A final summary step runs after all planned steps.</Text> : null}
      {lessons.length > 0 ? (
        <SectionMessage appearance="discovery" title="Past lessons changed this plan">
          {lessons.map((line, index) => <Text key={`plan-lesson-${index}`}>{line}</Text>)}
        </SectionMessage>
      ) : null}
    </Section>
  );
}

/**
 * Scrubbable flight recorder: the run's event log, oldest first. The
 * slider moves through the events; the table shows everything up to the
 * slider. "Gap" is the time since the previous event.
 *
 * @param {{timeline: object[], cursor: number, onScrub: (value: number) => void}} props
 */
function FlightRecorder({ timeline, cursor, onScrub }) {
  if (!timeline.length) {
    return (
      <Section title="Flight recorder">
        <Text>No events yet. They appear once the plan is created.</Text>
      </Section>
    );
  }
  const max = timeline.length - 1;
  const safeCursor = Math.max(0, Math.min(max, cursor));
  const visible = scrubTo(timeline, safeCursor);
  const frame = timeline[safeCursor];
  const rows = visible.map((event) => ({
    key: event.eventId,
    cells: [
      { key: 'seq', content: <Text>{event.seq}</Text> },
      {
        key: 'kind',
        content: <Lozenge appearance={eventAppearance(event.kind)}>{event.label}</Lozenge>,
      },
      { key: 'step', content: <Text>{event.stepIdx === undefined ? '' : event.stepIdx}</Text> },
      { key: 'duration', content: <Text>{event.durationLabel}</Text> },
    ],
  }));
  return (
    <Section
      title="Flight recorder"
      intro="Every event in this run, in order. Drag the slider to step through them."
    >
      <Text>
        {`Event ${safeCursor + 1} of ${timeline.length}: ${frame.label}${frame.title ? ` · ${frame.title}` : ''} · ${frame.durationLabel} after the previous event`}
      </Text>
      <Range
        value={safeCursor}
        min={0}
        max={max}
        step={1}
        onChange={(value) => onScrub(readRange(value))}
      />
      <DynamicTable
        head={{
          cells: [
            { key: 'seq', content: '#' },
            { key: 'kind', content: 'Event' },
            { key: 'step', content: 'Step' },
            { key: 'duration', content: 'Gap' },
          ],
        }}
        rows={rows}
      />
    </Section>
  );
}

/**
 * The Jira changes this run wrote or queued, one line each, with the same
 * status lozenge colours as the steps.
 *
 * @param {{effects?: object[], steps?: object[]}} props
 */
function JiraChanges({ effects, steps }) {
  const list = effects || [];
  return (
    <Section
      title="Jira changes"
      intro="Ticket Conductor writes to Jira only through this list. Each change has a fixed key, so a retry cannot write it twice."
    >
      {list.length === 0 ? <Text>No Jira changes yet.</Text> : (
        <Stack space="space.050">
          {list.map((effect) => (
            <Inline key={effect.requestKey} space="space.100" alignBlock="center">
              <StatusLozenge status={effect.status} />
              <Text>{effectRowCopy(effect, steps)}</Text>
            </Inline>
          ))}
        </Stack>
      )}
    </Section>
  );
}

function App() {
  const [issueKey, setIssueKey] = useState('');
  const [runs, setRuns] = useState([]);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // A short confirmation after an action worked (Retry step). Cleared by
  // the next action or Refresh.
  const [notice, setNotice] = useState('');
  const [retrying, setRetrying] = useState('');
  const [lessonBusy, setLessonBusy] = useState('');
  const [cursor, setCursor] = useState(0);
  const [replay, setReplay] = useState(null);
  const [replaying, setReplaying] = useState(false);
  const [forkIdx, setForkIdx] = useState('0');
  const [forkInput, setForkInput] = useState('');
  const [forking, setForking] = useState(false);
  const [trace, setTrace] = useState('');
  // Lazy initial state. `useState` calls this function once; it does not
  // store the function itself.
  const [poll, setPoll] = useState(() => initialPollState());
  // The run the panel is showing. Polls pass it so a list-order change
  // does not switch Epics out from under the person.
  const preferRunId = useRef('');
  // The run the person picked under "Runs on this Epic", or '' to follow
  // the newest run. Refresh passes this, not the run on screen, so a run
  // saved in Rovo after the panel loaded shows on the next Refresh.
  const pinnedRunId = useRef('');
  // Only the latest load may update the panel. A slow poll must not
  // overwrite Refresh, and it must not count as another error.
  const loadSeq = useRef(0);
  // The detail on screen, for the next poll. A poll for the same run sends
  // the events it already holds as `afterSeq` and merges the new ones.
  const shownDetail = useRef(null);
  // Timed polls since the last full events read (`eventReadPlan`).
  const pollsSinceFull = useRef(0);

  const load = useCallback(async (key, preferred, meta) => {
    const seq = loadSeq.current + 1;
    loadSeq.current = seq;
    try {
      const listed = await invoke('getRunsForIssue', { issueKey: key });
      if (seq !== loadSeq.current) {
        return null;
      }
      const nextRuns = listed?.runs || [];
      setRuns(nextRuns);
      if (nextRuns.length === 0) {
        shownDetail.current = null;
        setDetail(null);
        setCursor(0);
        // A poll that recovers clears the warning. Refresh, Retry, and
        // lesson updates set or keep their own message around this call.
        if (meta?.scheduledDelayMs) {
          setError('');
        }
        preferRunId.current = '';
        const snapshot = pollSnapshot(null);
        setPoll((prev) => reducePollState(prev, {
          type: 'snapshot',
          status: snapshot.status,
          active: snapshot.active,
          fingerprint: snapshot.fingerprint,
          scheduledDelayMs: meta?.scheduledDelayMs,
        }));
        return null;
      }
      const wanted = runToShow(nextRuns, preferred);
      // Only a timed poll of the active run already on screen asks for new
      // events only, and every tenth poll still reads them all. The first
      // load, Refresh, a picked run, a fork, and the reload after Retry or
      // a lesson change read every event, as before. See `eventReadPlan`.
      const held = shownDetail.current;
      const plan = eventReadPlan({
        scheduled: Boolean(meta?.scheduledDelayMs),
        held,
        runId: wanted.runId,
        pollsSinceFull: pollsSinceFull.current,
      });
      const payload = plan.afterSeq >= 0
        ? { runId: wanted.runId, afterSeq: plan.afterSeq }
        : { runId: wanted.runId };
      const full = withEventPage(held, await invoke('getRun', payload));
      if (seq !== loadSeq.current) {
        return full;
      }
      shownDetail.current = full;
      pollsSinceFull.current = plan.pollsSinceFull;
      setDetail(full);
      const length = full?.timeline?.length || 0;
      setCursor(length > 0 ? length - 1 : 0);
      if (meta?.scheduledDelayMs) {
        setError('');
      }
      preferRunId.current = full?.run?.runId || wanted.runId || '';
      const snapshot = pollSnapshot(full);
      setPoll((prev) => reducePollState(prev, {
        type: 'snapshot',
        status: snapshot.status,
        active: snapshot.active,
        fingerprint: snapshot.fingerprint,
        scheduledDelayMs: meta?.scheduledDelayMs,
      }));
      return full;
    } catch (loadError) {
      // A newer load owns the screen. Drop this failure so it cannot
      // start another backoff or replace the error the newer load set.
      if (seq !== loadSeq.current) {
        return null;
      }
      setPoll((prev) => reducePollState(prev, {
        type: 'error',
        scheduledDelayMs: meta?.scheduledDelayMs,
      }));
      throw loadError;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function start() {
      try {
        const context = await view.getContext();
        const key = context?.extension?.issue?.key || '';
        if (cancelled) {
          return;
        }
        setIssueKey(key);
        if (!key) {
          // No issue context. Treat it as an empty panel and do not poll.
          const snapshot = pollSnapshot(null);
          setPoll((prev) => reducePollState(prev, {
            type: 'snapshot',
            status: snapshot.status,
            active: snapshot.active,
            fingerprint: snapshot.fingerprint,
          }));
          return;
        }
        await load(key);
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : String(loadError));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    start();
    return () => {
      cancelled = true;
    };
  }, [load]);

  // Reschedule from the latest snapshot. One `setTimeout` per wait, so the
  // next wait can grow, shrink, or stop. A done run keeps polling until its
  // summary step finishes and its last Jira writes land (`isPollActive`).
  // A plan that is still
  // `planning` gets four short polls after each load the person started
  // (`PLANNING_FOLLOW_POLLS`), so a Refresh pressed just before the run
  // starts still follows it. Terminal runs, a plan past those polls, and an
  // Epic with no run return a null delay and this effect does not call the
  // resolver again. Refresh stays a button.
  // `pollTimerKey` changes after every load, so a quiet run at the 30 second
  // cap keeps polling (it stopped after six polls before, see poll.js).
  const timerKey = pollTimerKey(poll);
  useEffect(() => {
    if (!issueKey) {
      return undefined;
    }
    const delay = nextPollDelayMs({
      status: poll.status,
      active: poll.active,
      consecutiveErrors: poll.errors,
      changed: poll.changed,
      previousDelayMs: poll.delayMs,
      planningPolls: poll.planningPolls,
    });
    if (delay == null) {
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) {
        return;
      }
      load(issueKey, preferRunId.current, { scheduledDelayMs: delay }).catch((loadError) => {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : String(loadError));
        }
      });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // poll is read through timerKey: every load changes it.
  }, [issueKey, load, timerKey]);

  async function refresh() {
    setError('');
    setNotice('');
    setLoading(true);
    const before = detail?.run?.runId || '';
    try {
      const pinned = pinnedRunId.current;
      const full = await load(issueKey, pinned);
      const shown = full?.run?.runId || '';
      // A pinned run that is no longer listed fell back to the newest.
      if (pinned && shown && shown !== pinned) pinnedRunId.current = '';
      // A replay result or a trace belongs to the run it was made for.
      if (shown && shown !== before) {
        setReplay(null);
        setTrace('');
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }

  async function operateLesson(payload) {
    setLessonBusy(payload.lessonId || payload.op || 'add');
    setError('');
    try {
      const result = await invoke('lessonOp', payload);
      if (result && result.ok === false) {
        setError(result.error || 'The lesson could not be updated.');
      }
      await load(issueKey, pinnedRunId.current);
      return result;
    } catch (opError) {
      setError(opError instanceof Error ? opError.message : String(opError));
      return { ok: false };
    } finally {
      setLessonBusy('');
    }
  }

  async function retry(stepId) {
    setRetrying(stepId);
    setError('');
    setNotice('');
    try {
      const result = await invoke('retryStep', { stepId });
      if (result && result.ok === false) {
        setError(result.error || 'The step could not be retried.');
      } else {
        const step = (detail?.steps || []).find((item) => item.stepId === stepId);
        setNotice(retryNoticeCopy(step));
      }
      await load(issueKey, detail?.run?.runId);
    } catch (retryError) {
      setError(retryError instanceof Error ? retryError.message : String(retryError));
    } finally {
      setRetrying('');
    }
  }

  async function onReplay() {
    const runId = detail?.run?.runId;
    if (!runId) {
      return;
    }
    setReplaying(true);
    setError('');
    setReplay(null);
    try {
      const result = await invoke('replayRun', { runId });
      if (result && result.ok === false) {
        setError(result.error || 'Replay did not finish.');
      } else {
        setReplay(result);
      }
    } catch (replayError) {
      setError(replayError instanceof Error ? replayError.message : String(replayError));
    } finally {
      setReplaying(false);
    }
  }

  /**
   * Show another run of this Epic. Same two invokes as Refresh. Later
   * polls keep this run because `load` stores it in `preferRunId`. A
   * replay result or a trace belongs to the run it was made for, so both
   * are cleared.
   *
   * @param {string} runId
   */
  async function showRun(runId) {
    setError('');
    setNotice('');
    setReplay(null);
    setTrace('');
    setLoading(true);
    pinnedRunId.current = pinnedRunAfterPick(runId, runs);
    try {
      await load(issueKey, runId);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }

  async function onFork() {
    const runId = detail?.run?.runId;
    if (!runId) {
      return;
    }
    setError('');
    setNotice('');
    // Check the step number here so a typo gets a plain sentence instead
    // of the store's validation message.
    const parsed = parseForkStep(forkIdx, detail?.steps || []);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setForking(true);
    try {
      /** @type {Record<string, unknown>} */
      const payload = { runId, stepIdx: parsed.stepIdx };
      if (forkInput.trim().length > 0) {
        payload.input = forkInput;
      }
      const result = await invoke('forkRun', payload);
      if (result && result.ok === false) {
        setError(result.error || 'The fork did not start.');
      } else if (result?.runId) {
        setReplay(null);
        setTrace('');
        // The fork is the newest run now, so Refresh follows the newest.
        pinnedRunId.current = '';
        await load(issueKey, result.runId);
      }
    } catch (forkError) {
      setError(forkError instanceof Error ? forkError.message : String(forkError));
    } finally {
      setForking(false);
    }
  }

  async function onExport() {
    const runId = detail?.run?.runId;
    if (!runId) {
      return;
    }
    try {
      const result = await invoke('exportRunTrace', { runId });
      if (result && result.ok === false) {
        setError(result.error || 'The trace could not be exported.');
      } else {
        setTrace(JSON.stringify(result?.otlp ?? result, null, 2));
      }
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : String(exportError));
    }
  }

  if (loading && !detail) {
    return <Spinner label="Loading the runs for this Epic" />;
  }

  if (!runs.length) {
    const empty = emptyRunCopy();
    return (
      <Stack space="space.200">
        <EmptyState
          header={empty.header}
          description={empty.description}
        />
        {error ? (
          <SectionMessage appearance="warning" title="Something did not work">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}
        <Button onClick={refresh}>Refresh</Button>
      </Stack>
    );
  }

  const run = detail?.run;
  const panelSteps = detail?.steps || [];
  const blockedCopy = blockedRunCopy({ run, steps: panelSteps });
  const reviewCopy = awaitingReviewCopy({ run, steps: panelSteps });
  const budgetCopy = run ? budgetBadgeCopy({ run, schedule: detail?.schedule }) : null;
  const routingCopy = routingHintCopy(panelSteps);
  // Same copied set as the plan rows ("copied from the earlier run"), so
  // a fork's banner counts only the child issues this run made.
  const stageCopy = runStageCopy({
    run,
    steps: panelSteps,
    effects: detail?.effects,
    copied: planRowContext(panelSteps, run, detail?.events).copied,
  });
  const forkCopy = forkedRunCopy(run);
  const projectKey = run?.projectKey || runs[0].projectKey || '';
  const epicKey = run?.epicKey || issueKey;
  const runStatus = run?.status || runs[0].status;
  // Before dispatch the blast card is the preview to check, so it leads
  // the Run tab. After dispatch the steps lead and the card follows.
  const previewFirst = runStatus === 'planning';
  const progressCopy = runProgressCopy(panelSteps, runStatus);
  const shownRunId = run?.runId || '';

  return (
    <Stack space="space.200">
      {/* 1. Now: what this run is and where it stands. */}
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="small">{displayGoal(run?.goal || runs[0].goal)}</Heading>
          <Button appearance="subtle" isDisabled={loading} onClick={refresh}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </Button>
        </Inline>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <StatusLozenge status={runStatus} why={runWhy(run)} />
          {budgetCopy ? <Lozenge appearance={budgetCopy.appearance}>{budgetCopy.label}</Lozenge> : null}
        </Inline>
        {progressCopy ? <Text>{progressCopy}</Text> : null}
        {budgetCopy ? <Text>{budgetCopy.body}</Text> : null}
        {hasEffectMetrics(detail?.effectMetrics) ? <Text>{effectMetricsSummary(detail.effectMetrics)}</Text> : null}
        {hasChaosActivity(detail?.chaos) ? <Text>{chaosSummary(detail.chaos)}</Text> : null}
        {routingCopy ? <Text>{routingCopy}</Text> : null}
      </Stack>

      {/* 2. Anything that needs a person, above the tabs. */}
      {error ? (
        <SectionMessage appearance="warning" title="Something did not work">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
      {notice ? (
        <SectionMessage appearance="information" title="Retry sent">
          <Text>{notice}</Text>
        </SectionMessage>
      ) : null}
      {stageCopy ? (
        <SectionMessage appearance={stageCopy.appearance} title={stageCopy.title}>
          <Text>{stageCopy.body}</Text>
        </SectionMessage>
      ) : null}
      {forkCopy ? (
        <SectionMessage appearance="discovery" title={forkCopy.title}>
          <Text>{forkCopy.body}</Text>
        </SectionMessage>
      ) : null}
      {blockedCopy ? (
        <SectionMessage appearance="error" title={blockedCopy.title}>
          <Text>{blockedCopy.body}</Text>
        </SectionMessage>
      ) : null}
      {reviewCopy?.gate ? (
        <SectionMessage appearance="warning" title={reviewCopy.gate.title}>
          <Text>{reviewCopy.gate.body}</Text>
        </SectionMessage>
      ) : null}
      {reviewCopy?.lead ? (
        <SectionMessage appearance="warning" title={reviewCopy.lead.title}>
          <Text>{reviewCopy.lead.body}</Text>
        </SectionMessage>
      ) : null}

      {/* 3. Detail and history. */}
      <Tabs id="conductor-run">
        <TabList>
          <Tab>Run</Tab>
          <Tab>Timeline</Tab>
          <Tab>Memory</Tab>
          <Tab>Lessons</Tab>
        </TabList>
        <TabPanel>
          <Stack space="space.300">
            {previewFirst ? <BlastRadius blast={detail?.blast} /> : null}
            {detail ? <PlanView steps={detail.steps} planCard={detail.planCard} runStatus={runStatus} run={detail.run} events={detail.events} /> : null}
            <Section title="Steps">
              {detail ? <StepTable run={detail} onRetry={retry} retrying={retrying} /> : <Spinner />}
            </Section>
            {panelSteps.some((step) => subAgentLines(step).length > 0) ? (
              <Section
                title="Step briefs"
                intro="What each step was asked to do, which Jira tools it may use, and its limits."
              >
                {panelSteps.filter((step) => subAgentLines(step).length > 0).map((step) => (
                  <Stack key={step.stepId || step.idx} space="space.050">
                    {subAgentLines(step).map((line, index) => (
                      <Text key={`${step.stepId || step.idx}-${index}`}>{line}</Text>
                    ))}
                  </Stack>
                ))}
              </Section>
            ) : null}
            {previewFirst ? null : <BlastRadius blast={detail?.blast} />}
            <JiraChanges effects={detail?.effects} steps={panelSteps} />
          </Stack>
        </TabPanel>
        <TabPanel>
          <Stack space="space.300">
            <FlightRecorder
              timeline={detail?.timeline || []}
              cursor={cursor}
              onScrub={setCursor}
            />
            <Section
              title="Replay run"
              intro="A dry run: checks this run against Jira as it is today, using the lessons that applied when the run started. Replay writes nothing to Jira."
            >
              <Inline space="space.100">
                <Button appearance="primary" isDisabled={replaying} onClick={onReplay}>
                  {replaying ? 'Replaying…' : 'Replay run'}
                </Button>
              </Inline>
              {replay ? (
                <SectionMessage appearance="information" title="Replay result">
                  <Text>{replaySummaryCopy(replay)}</Text>
                  {replayNewerLessonsCopy(replay) ? <Text>{replayNewerLessonsCopy(replay)}</Text> : null}
                </SectionMessage>
              ) : null}
            </Section>
            <Section
              title="Fork run from a step"
              intro="Starts a new run from one step, using the step numbers in the plan. Every step that depends on it runs again, and so does the step itself if you give it new input. The other steps keep their results. This run stays as it is."
            >
              <Inline space="space.100" alignBlock="end" shouldWrap>
                <Textfield
                  placeholder="Step number from the plan"
                  value={forkIdx}
                  onChange={(value) => setForkIdx(readControlValue(value))}
                />
                <Textfield
                  placeholder="New input for that step (optional)"
                  value={forkInput}
                  onChange={(value) => setForkInput(readControlValue(value))}
                />
                <Button appearance="warning" isDisabled={forking} onClick={onFork}>
                  {forking ? 'Forking…' : 'Fork run'}
                </Button>
              </Inline>
            </Section>
            <Section
              title="Export"
              intro="Shows this run as an OpenTelemetry trace (JSON) that you can copy into a tracing tool."
            >
              <Inline space="space.100">
                <Button onClick={onExport}>Show trace</Button>
              </Inline>
              {trace ? <CodeBlock language="json" text={trace} shouldWrapLongLines /> : null}
            </Section>
            {runs.length > 1 ? (
              <Section
                title="Runs on this Epic"
                intro="Newest first. A fork is a new run, so the run it came from is listed here. Pick one to show it in this panel."
              >
                <Stack space="space.050">
                  {runs.slice(0, RUN_CHOICES_MAX).map((item, position) => (
                    <Inline key={item.runId} space="space.100" alignBlock="center">
                      <Button
                        appearance={item.runId === shownRunId ? 'primary' : 'subtle'}
                        isDisabled={loading || item.runId === shownRunId}
                        onClick={() => showRun(item.runId)}
                      >
                        {runChoiceLabel(item, position)}
                      </Button>
                      {item.runId === shownRunId ? <Text>Showing</Text> : null}
                    </Inline>
                  ))}
                </Stack>
              </Section>
            ) : null}
          </Stack>
        </TabPanel>
        <TabPanel>
          <MemoryView
            applied={detail?.appliedMemories || []}
            planCard={detail?.planCard || ''}
            memories={detail?.memories || []}
          />
        </TabPanel>
        <TabPanel>
          <LessonsView
            lessons={detail?.lessons || []}
            projectKey={projectKey}
            epicKey={epicKey}
            onOp={operateLesson}
            busy={lessonBusy}
          />
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
