import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { LocalAiProvider, LocalAiStatus } from './types';

interface AssistantViewProps {
  noteTitle: string | null;
  noteContent: string | null;
  onStatus: (status: string) => void;
}

const DEFAULT_ENDPOINTS: Record<LocalAiProvider, string> = {
  ollama: 'http://127.0.0.1:11434',
  llamaCpp: 'http://127.0.0.1:8080',
};

const QUICK_PROMPTS = [
  { label: 'Summarize note', prompt: 'Summarize this note in a few clear bullets.' },
  { label: 'Continue writing', prompt: 'Continue this note in the same voice with the next useful paragraph.' },
  { label: 'Find action items', prompt: 'List any concrete action items in this note. If there are none, say so briefly.' },
];

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function AssistantView({ noteTitle, noteContent, onStatus }: AssistantViewProps) {
  const [status, setStatus] = useState<LocalAiStatus | null>(null);
  const [provider, setProvider] = useState<LocalAiProvider>('ollama');
  const [endpoint, setEndpoint] = useState(DEFAULT_ENDPOINTS.ollama);
  const [model, setModel] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [useNote, setUseNote] = useState(true);
  const [response, setResponse] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [asking, setAsking] = useState(false);
  const requestId = useRef(0);

  const applyStatus = useCallback((next: LocalAiStatus) => {
    setStatus(next);
    setProvider(next.provider);
    setEndpoint(next.endpoint);
    setModel(next.model);
    setEnabled(next.enabled);
  }, []);

  const load = useCallback(
    async (announce = false) => {
      setRefreshing(true);
      setError(null);
      try {
        const next = await api.localAiStatus();
        applyStatus(next);
        if (announce) {
          onStatus(next.supported ? 'Local assistant status refreshed' : 'Local assistant hardware gate is not met');
        }
      } catch (cause) {
        const text = message(cause);
        setError(text);
        onStatus(`Could not check local assistant: ${text}`);
      } finally {
        setRefreshing(false);
      }
    },
    [applyStatus, onStatus],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const saveSettings = async () => {
    setSaving(true);
    setError(null);
    try {
      const next = await api.configureLocalAi(provider, endpoint.trim(), model.trim(), enabled);
      applyStatus(next);
      onStatus('Local assistant settings saved');
    } catch (cause) {
      const text = message(cause);
      setError(text);
      onStatus(`Could not save local assistant settings: ${text}`);
    } finally {
      setSaving(false);
    }
  };

  const readyToAsk = Boolean(
    status?.supported && status.runtimeAvailable && enabled && model.trim() && !asking,
  );
  const canAsk = Boolean(readyToAsk && prompt.trim());

  const ask = async (overridePrompt?: string, includeNote = useNote) => {
    const text = (overridePrompt ?? prompt).trim();
    if (!text) return;
    const id = requestId.current + 1;
    requestId.current = id;
    setAsking(true);
    setError(null);
    try {
      const context = includeNote && noteContent ? noteContent : null;
      const answer = await api.localAiComplete(text, context);
      if (id !== requestId.current) return;
      setResponse(answer);
      onStatus('Local assistant responded');
    } catch (cause) {
      if (id !== requestId.current) return;
      const errorText = message(cause);
      setError(errorText);
      onStatus(`Local assistant failed: ${errorText}`);
    } finally {
      if (id === requestId.current) setAsking(false);
    }
  };

  const changeProvider = (next: LocalAiProvider) => {
    const previousDefault = DEFAULT_ENDPOINTS[provider];
    setProvider(next);
    if (endpoint.trim() === previousDefault) {
      setEndpoint(DEFAULT_ENDPOINTS[next]);
    }
  };

  const models = status?.models ?? [];
  const hasNote = Boolean(noteContent);
  const statusLabel = !status
    ? 'Checking…'
    : !status.supported
      ? 'Gated'
      : status.runtimeAvailable
        ? 'Ready'
        : 'Runtime offline';

  return (
    <div className="assistant-view">
      <div className="view-toolbar">
        <button className="button primary" onClick={() => void saveSettings()} disabled={saving}>
          {saving ? 'Saving…' : 'Save settings'}
        </button>
        <button className="button subtle" onClick={() => void load(true)} disabled={refreshing}>
          {refreshing ? 'Checking…' : 'Refresh status'}
        </button>
        <span className="toolbar-note">Loopback only · no cloud requests</span>
      </div>

      <div className="assistant-body">
        <aside className="assistant-side">
          <section className="assistant-card">
            <div className="assistant-card-head">
              <h2>Hardware gate</h2>
              <span>{statusLabel}</span>
            </div>
            <p className="assistant-copy">
              Local assistance stays off unless this device has enough memory and CPU headroom.
              Marknotes never downloads a model or sends note text off this machine.
            </p>
            <dl className="assistant-stats">
              <div>
                <dt>Memory</dt>
                <dd>{status ? `${status.ramGb.toFixed(1)} GB` : '…'}</dd>
              </div>
              <div>
                <dt>CPU cores</dt>
                <dd>{status?.cpuCores ?? '…'}</dd>
              </div>
              <div>
                <dt>Local runtime</dt>
                <dd>{status?.runtimeAvailable ? 'Reachable' : 'Not detected'}</dd>
              </div>
              <div>
                <dt>Models found</dt>
                <dd>{models.length}</dd>
              </div>
            </dl>
            {status?.reason && <div className="assistant-warning">{status.reason}</div>}
            {status?.supported && !status.runtimeAvailable && (
              <div className="assistant-hint">
                Start Ollama or a llama.cpp server on the endpoint below, then refresh. Model files
                are managed by your local runtime.
              </div>
            )}
          </section>

          <section className="assistant-card">
            <div className="assistant-card-head">
              <h2>Local runtime</h2>
              <span>Private</span>
            </div>
            <label className="assistant-field">
              <span>Provider</span>
              <select
                value={provider}
                onChange={(event) => changeProvider(event.target.value as LocalAiProvider)}
              >
                <option value="ollama">Ollama</option>
                <option value="llamaCpp">llama.cpp server</option>
              </select>
            </label>
            <label className="assistant-field">
              <span>Loopback endpoint</span>
              <input
                value={endpoint}
                onChange={(event) => setEndpoint(event.target.value)}
                placeholder={DEFAULT_ENDPOINTS[provider]}
                spellCheck={false}
              />
            </label>
            <label className="assistant-field">
              <span>Model</span>
              <input
                list="local-ai-models"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder={models[0] ?? 'Choose a model installed in your runtime'}
                spellCheck={false}
              />
              <datalist id="local-ai-models">
                {models.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </label>
            <label className="assistant-toggle">
              <input
                type="checkbox"
                checked={enabled}
                disabled={!status?.supported}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <div>
                <strong>Enable local assistant</strong>
                <small>Only available when the hardware gate passes.</small>
              </div>
            </label>
          </section>
        </aside>

        <section className="assistant-workspace">
          <div className="assistant-workspace-head">
            <div>
              <h2>Ask the local assistant</h2>
              <span>
                {useNote && noteTitle ? `Current note: ${noteTitle}` : 'No note context attached'}
              </span>
            </div>
            <span className="assistant-privacy">Runs on this device</span>
          </div>

          <div className="assistant-quick-actions">
            {QUICK_PROMPTS.map((item) => (
              <button
                key={item.label}
                className="button subtle"
                disabled={!hasNote || !readyToAsk}
                onClick={() => {
                  setPrompt(item.prompt);
                  setUseNote(true);
                  void ask(item.prompt, true);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          <textarea
            className="assistant-prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="Ask for a summary, a rewrite, a continuation, or a question about the current note…"
            aria-label="Local assistant prompt"
          />

          <div className="assistant-run-row">
            <label className="assistant-context-toggle">
              <input
                type="checkbox"
                checked={useNote}
                disabled={!hasNote}
                onChange={(event) => setUseNote(event.target.checked)}
              />
              Include current note as context
            </label>
            <button className="button primary" onClick={() => void ask()} disabled={!canAsk}>
              {asking ? 'Thinking locally…' : 'Ask local model'}
            </button>
          </div>

          {error && <div className="assistant-error">{error}</div>}

          <div className="assistant-response-head">
            <strong>Response</strong>
            <span>{response ? `${response.length.toLocaleString()} characters` : 'Nothing yet'}</span>
          </div>
          <div className={`assistant-response ${response ? '' : 'is-empty'}`} aria-live="polite">
            {response || 'Responses from your local model will appear here.'}
          </div>
        </section>
      </div>
    </div>
  );
}
