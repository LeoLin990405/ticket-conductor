/**
 * Run panel for an Epic (WP8).
 *
 * UI Kit only: every visual element comes from `@forge/react`. The panel reads
 * the store through the resolver. The only write is Retry on a failed or
 * blocked step, which re-queues that step.
 */

import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { invoke, router, view } from '@forge/bridge';

import { canRetry, isRunning, lozengeAppearance } from './status.js';

/**
 * @param {string} issueKey
 */
function openIssue(issueKey) {
  router.navigate(`/browse/${issueKey}`);
}

/**
 * @param {{status?: string}} props
 */
function StatusLozenge({ status }) {
  return <Lozenge appearance={lozengeAppearance(status)}>{status || 'unknown'}</Lozenge>;
}

/**
 * @param {{run: any, onRetry: (stepId: string) => void, retrying: string}} props
 */
function StepTable({ run, onRetry, retrying }) {
  const rows = (run.steps || []).map((step) => ({
    key: step.stepId,
    cells: [
      { key: 'idx', content: <Text>{step.idx}</Text> },
      { key: 'title', content: <Text>{step.title}</Text> },
      { key: 'type', content: <Text>{step.workerType}</Text> },
      { key: 'status', content: <StatusLozenge status={step.status} /> },
      { key: 'attempt', content: <Text>{step.attempt}</Text> },
      {
        key: 'issue',
        content: step.childIssueKey
          ? (
            <Button appearance="subtle" onClick={() => openIssue(step.childIssueKey)}>
              {step.childIssueKey}
            </Button>
          )
          : <Text>Pending</Text>,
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
              {retrying === step.stepId ? 'Retrying' : 'Retry step'}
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
          { key: 'idx', content: 'Idx' },
          { key: 'title', content: 'Title' },
          { key: 'type', content: 'Worker' },
          { key: 'status', content: 'Status' },
          { key: 'attempt', content: 'Attempt' },
          { key: 'issue', content: 'Child issue' },
          { key: 'retry', content: 'Retry' },
        ],
      }}
      rows={rows}
    />
  );
}

function App() {
  const [issueKey, setIssueKey] = useState('');
  const [runs, setRuns] = useState([]);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState('');

  const load = useCallback(async (key) => {
    const listed = await invoke('getRunsForIssue', { issueKey: key });
    const nextRuns = listed?.runs || [];
    setRuns(nextRuns);
    if (nextRuns.length === 0) {
      setDetail(null);
      return null;
    }
    const full = await invoke('getRun', { runId: nextRuns[0].runId });
    setDetail(full);
    return full?.run?.status;
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer = null;

    async function start() {
      try {
        const context = await view.getContext();
        const key = context?.extension?.issue?.key || '';
        if (cancelled) {
          return;
        }
        setIssueKey(key);
        const status = await load(key);
        if (cancelled) {
          return;
        }
        if (isRunning(status)) {
          timer = setInterval(() => {
            load(key).catch((loadError) => {
              setError(loadError instanceof Error ? loadError.message : String(loadError));
            });
          }, 5000);
        }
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
      if (timer) {
        clearInterval(timer);
      }
    };
  }, [load]);

  async function refresh() {
    setError('');
    setLoading(true);
    try {
      await load(issueKey);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }

  async function retry(stepId) {
    setRetrying(stepId);
    setError('');
    try {
      const result = await invoke('retryStep', { stepId });
      if (result && result.ok === false) {
        setError(result.error || 'Retry failed');
      }
      await load(issueKey);
    } catch (retryError) {
      setError(retryError instanceof Error ? retryError.message : String(retryError));
    } finally {
      setRetrying('');
    }
  }

  if (loading && !detail) {
    return <Spinner label="Loading Conductor runs" />;
  }

  if (!runs.length) {
    return (
      <Stack space="space.200">
        <EmptyState
          header="No Conductor run on this issue"
          description="Ask the Conductor agent to plan and run this Epic. The run appears here after plan-split."
        />
        <Button onClick={refresh}>Refresh</Button>
      </Stack>
    );
  }

  const run = detail?.run;
  const blocked = run && (run.status === 'blocked' || run.status === 'failed');

  return (
    <Stack space="space.200">
      <Heading size="small">{run?.goal || runs[0].goal}</Heading>
      <StatusLozenge status={run?.status || runs[0].status} />
      {blocked ? (
        <SectionMessage appearance="error" title="This run is blocked">
          <Text>A step failed or exhausted its retries. Retry the blocked step, or ask Conductor for status.</Text>
        </SectionMessage>
      ) : null}
      {error ? (
        <SectionMessage appearance="warning" title="The panel could not refresh">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
      <Button onClick={refresh}>Refresh</Button>
      {detail ? <StepTable run={detail} onRetry={retry} retrying={retrying} /> : <Spinner />}
      <Heading size="xsmall">Effects</Heading>
      {(detail?.effects || []).length === 0 ? <Text>No effects yet.</Text> : (
        <Stack space="space.050">
          {detail.effects.map((effect) => (
            <Text key={effect.requestKey}>
              {`${effect.kind} · ${effect.status}`}
            </Text>
          ))}
        </Stack>
      )}
      <Heading size="xsmall">Memory</Heading>
      {(detail?.memories || []).length === 0 ? <Text>No memories for this run.</Text> : (
        <Stack space="space.050">
          {detail.memories.map((memory) => (
            <Text key={memory.memId}>
              {`${memory.memType}: ${memory.text}`}
            </Text>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
