import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createDeployment,
  deleteDeployment,
  fetchDeploymentById,
  fetchDeployments,
  stopDeployment,
  type Deployment,
} from "./api";
import "./App.css";

const STATUS_ANIMATION_MS = 850;
const PENDING_CREATE_DEPLOYMENT_ID = "__pending_create__";

type EnvField = { key: string; value: string };

function deriveNameFromGitUrl(gitUrl: string) {
  const cleaned = gitUrl.trim().replace(/\.git$/, "");

  if (!cleaned) {
    return `deployment-${Date.now()}`;
  }

  let candidate: string;

  if (cleaned.startsWith("git@")) {
    const parts = cleaned.split(":");
    candidate = parts[parts.length - 1] ?? "";
  } else {
    try {
      const url = new URL(cleaned);
      candidate = url.pathname;
    } catch {
      const parts = cleaned.split("/");
      candidate = parts[parts.length - 1] ?? "";
    }
  }

  const name = candidate
    .split("/")
    .filter(Boolean)
    .pop()
    ?.replace(/[^a-zA-Z0-9-_]/g, "-")
    .toLowerCase();

  return name || `deployment-${Date.now()}`;
}

function formatTime(value: string) {
  return new Date(value).toLocaleString();
}

function statusLabel(status: Deployment["status"]) {
  switch (status) {
    case "pending":
      return "Queued";
    case "building":
      return "Building";
    case "deploying":
      return "Deploying";
    case "running":
      return "Running";
    case "failed":
      return "Failed";
    case "stopped":
      return "Stopped";
    default:
      return status;
  }
}

function App() {
  const [gitUrl, setGitUrl] = useState("");
  const [name, setName] = useState("");
  const [submittingDeploymentId, setSubmittingDeploymentId] = useState<
    string | null
  >(null);
  const [selectedDeploymentId, setSelectedDeploymentId] = useState<
    string | null
  >(null);
  const [logLines, setLogLines] = useState<string[]>([]);
  const [logError, setLogError] = useState<string | null>(null);
  const [animatedStatusIds, setAnimatedStatusIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [deleteCandidate, setDeleteCandidate] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [envFields, setEnvFields] = useState<EnvField[]>([
    { key: "", value: "" },
  ]);

  const logContainerRef = useRef<HTMLDivElement>(null);
  const previousStatusesRef = useRef<Map<string, Deployment["status"]>>(
    new Map(),
  );
  const statusAnimationTimersRef = useRef<
    Map<string, ReturnType<typeof setTimeout>>
  >(new Map());
  const queryClient = useQueryClient();

  const markStatusChanged = (id: string) => {
    setAnimatedStatusIds((previous) => {
      const next = new Set(previous);
      next.add(id);
      return next;
    });

    const existingTimer = statusAnimationTimersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      setAnimatedStatusIds((previous) => {
        if (!previous.has(id)) {
          return previous;
        }

        const next = new Set(previous);
        next.delete(id);
        return next;
      });
      statusAnimationTimersRef.current.delete(id);
    }, STATUS_ANIMATION_MS);

    statusAnimationTimersRef.current.set(id, timer);
  };

  const selectDeployment = (id: string) => {
    setSelectedDeploymentId(id);
    setLogLines([]);
    setLogError(null);
  };

  const deploymentsQuery = useQuery({
    queryKey: ["deployments"],
    queryFn: fetchDeployments,
    refetchInterval: 2_000,
  });

  const createDeploymentMutation = useMutation({
    mutationFn: ({ nextGitUrl, name }: { nextGitUrl: string; name: string }) =>
      createDeployment(
        nextGitUrl,
        name,
        envFields.reduce<Record<string, string>>((accumulator, field) => {
          const key = field.key.trim();
          if (!key) {
            return accumulator;
          }

          accumulator[key] = field.value;
          return accumulator;
        }, {}),
      ),
    onSuccess: ({ id }) => {
      setSubmittingDeploymentId(id);
      selectDeployment(id);
      setEnvFields([{ key: "", value: "" }]);
      queryClient.invalidateQueries({ queryKey: ["deployments"] });
    },
    onError: () => {
      setSubmittingDeploymentId(null);
    },
  });

  const stopDeploymentMutation = useMutation({
    mutationFn: (id: string) => stopDeployment(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ["deployments"] });
      queryClient.invalidateQueries({ queryKey: ["deployment", id] });
    },
  });

  const deleteDeploymentMutation = useMutation({
    mutationFn: (id: string) => deleteDeployment(id),
    onSuccess: (_, id) => {
      if (selectedDeploymentId === id) {
        setSelectedDeploymentId(null);
        setLogLines([]);
        setLogError(null);
      }

      setDeleteCandidate(null);

      queryClient.invalidateQueries({ queryKey: ["deployments"] });
      queryClient.removeQueries({ queryKey: ["deployment", id] });
    },
  });

  const deployments = useMemo(
    () => deploymentsQuery.data ?? [],
    [deploymentsQuery.data],
  );
  const effectiveSelectedDeploymentId =
    selectedDeploymentId ?? (deployments.length ? deployments[0].id : null);

  const selectedDeploymentQuery = useQuery({
    queryKey: ["deployment", effectiveSelectedDeploymentId],
    queryFn: () => fetchDeploymentById(effectiveSelectedDeploymentId as string),
    enabled: Boolean(effectiveSelectedDeploymentId),
    refetchInterval: 2_000,
  });

  const statusSnapshot = useMemo(() => {
    const snapshot = new Map<string, Deployment["status"]>();

    for (const deployment of deployments) {
      snapshot.set(deployment.id, deployment.status);
    }

    if (selectedDeploymentQuery.data) {
      snapshot.set(
        selectedDeploymentQuery.data.id,
        selectedDeploymentQuery.data.status,
      );
    }

    return snapshot;
  }, [deployments, selectedDeploymentQuery.data]);

  useEffect(() => {
    const previousStatuses = previousStatusesRef.current;

    for (const [id, status] of statusSnapshot) {
      const previous = previousStatuses.get(id);
      if (previous && previous !== status) {
        markStatusChanged(id);
      }
    }

    previousStatuses.clear();
    for (const [id, status] of statusSnapshot) {
      previousStatuses.set(id, status);
    }
  }, [statusSnapshot]);

  useEffect(() => {
    const timers = statusAnimationTimersRef.current;

    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!effectiveSelectedDeploymentId) {
      return;
    }

    const stream = new EventSource(
      `/deployments/${effectiveSelectedDeploymentId}/logs`,
    );

    stream.onmessage = (event) => {
      setLogLines((previous) => {
        if (previous[previous.length - 1] === event.data) {
          return previous;
        }

        return [...previous, event.data];
      });
    };

    stream.onerror = () => {
      setLogError(
        "Log stream disconnected. Select this deployment again to reconnect.",
      );
      stream.close();
    };

    return () => {
      stream.close();
    };
  }, [effectiveSelectedDeploymentId]);

  useEffect(() => {
    if (!logContainerRef.current) {
      return;
    }

    logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
  }, [logLines]);

  const activeDeployment = useMemo(() => {
    if (!effectiveSelectedDeploymentId) {
      return null;
    }

    return (
      selectedDeploymentQuery.data ??
      deployments.find(
        (deployment) => deployment.id === effectiveSelectedDeploymentId,
      ) ??
      null
    );
  }, [
    effectiveSelectedDeploymentId,
    selectedDeploymentQuery.data,
    deployments,
  ]);

  const isActiveDeploymentInProgress = Boolean(
    activeDeployment &&
    ["pending", "building", "deploying"].includes(activeDeployment.status),
  );

  const trackedSubmittingDeployment =
    submittingDeploymentId &&
    submittingDeploymentId !== PENDING_CREATE_DEPLOYMENT_ID
      ? selectedDeploymentQuery.data?.id === submittingDeploymentId
        ? selectedDeploymentQuery.data
        : deployments.find(
            (deployment) => deployment.id === submittingDeploymentId,
          )
      : null;

  const isAwaitingTrackedDeployment = Boolean(
    submittingDeploymentId && !trackedSubmittingDeployment,
  );

  const isTrackedDeploymentInProgress = Boolean(
    trackedSubmittingDeployment &&
    ["pending", "building", "deploying"].includes(
      trackedSubmittingDeployment.status,
    ),
  );

  const handleDeploy = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextGitUrl = gitUrl.trim();

    if (!nextGitUrl) {
      return;
    }

    setSubmittingDeploymentId(PENDING_CREATE_DEPLOYMENT_ID);

    createDeploymentMutation.mutate({
      nextGitUrl,
      name: name.trim() || deriveNameFromGitUrl(nextGitUrl),
    });
  };

  const addEnvField = () => {
    setEnvFields((previous) => [...previous, { key: "", value: "" }]);
  };

  const removeEnvField = (index: number) => {
    setEnvFields((previous) => {
      const next = previous.filter((_, currentIndex) => currentIndex !== index);
      return next.length ? next : [{ key: "", value: "" }];
    });
  };

  const updateEnvField = (
    index: number,
    property: keyof EnvField,
    value: string,
  ) => {
    setEnvFields((previous) =>
      previous.map((field, currentIndex) =>
        currentIndex === index ? { ...field, [property]: value } : field,
      ),
    );
  };

  const canStopDeployment =
    activeDeployment &&
    !["failed", "stopped"].includes(activeDeployment.status) &&
    !stopDeploymentMutation.isPending &&
    !deleteDeploymentMutation.isPending;

  const canDeleteDeployment =
    activeDeployment &&
    !deleteDeploymentMutation.isPending &&
    !stopDeploymentMutation.isPending;

  const isBuildAndDeployBusy =
    createDeploymentMutation.isPending ||
    isAwaitingTrackedDeployment ||
    isTrackedDeploymentInProgress ||
    isActiveDeploymentInProgress;

  const confirmDeleteDeployment = () => {
    if (!deleteCandidate || deleteDeploymentMutation.isPending) {
      return;
    }

    deleteDeploymentMutation.mutate(deleteCandidate.id);
  };

  return (
    <main className="app-shell">
      <header className="page-header">
        <p className="eyebrow">Deploy Console</p>
        <h1>Ship from GitHub. Watch log live.</h1>
      </header>

      <section className="workspace">
        <aside className="panel controls">
          <h2>Create deployment</h2>

          <form className="deploy-form" onSubmit={handleDeploy}>
            <label htmlFor="name" style={{ display: "none" }}>
              Deployment Name
            </label>
            <input
              id="name"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Project Name (optional)"
            />
            <label htmlFor="git-url" style={{ display: "none" }}>
              GitHub repository URL
            </label>
            <input
              id="git-url"
              type="url"
              value={gitUrl}
              onChange={(event) => setGitUrl(event.target.value)}
              placeholder="https://github.com/user/repo"
              required
            />

            <div className="env-vars-section">
              <div className="env-vars-header-row">
                <p>Environment variables</p>
              </div>

              {envFields.map((field, index) => (
                <div className="env-var-row" key={`env-${index}`}>
                  <input
                    type="text"
                    placeholder="KEY"
                    value={field.key}
                    onChange={(event) =>
                      updateEnvField(index, "key", event.target.value)
                    }
                  />
                  <input
                    type="text"
                    placeholder="value"
                    value={field.value}
                    onChange={(event) =>
                      updateEnvField(index, "value", event.target.value)
                    }
                  />
                  <div className="env-var-actions">
                    {index === envFields.length - 1 && (
                      <button
                        type="button"
                        className="env-icon-button"
                        onClick={addEnvField}
                        title="Add environment variable"
                      >
                        +
                      </button>
                    )}
                    {envFields.length > 1 && (
                      <button
                        type="button"
                        className="env-icon-button env-remove-button"
                        onClick={() => removeEnvField(index)}
                        title="Remove environment variable"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <button type="submit" disabled={isBuildAndDeployBusy}>
              {createDeploymentMutation.isPending
                ? "Creating..."
                : isBuildAndDeployBusy
                  ? "Deploying..."
                  : "Build and Deploy"}
            </button>
          </form>

          {createDeploymentMutation.isError && (
            <p className="error">
              {(createDeploymentMutation.error as Error).message}
            </p>
          )}

          <div className="deployments-header">
            <h3>Recent deployments</h3>
            <span>{deployments.length}</span>
          </div>

          <div className="deployments-list">
            {deploymentsQuery.isLoading && (
              <p className="muted">Loading deployments...</p>
            )}

            {!deploymentsQuery.isLoading && deployments.length === 0 && (
              <p className="muted">
                No deployments yet. Submit a GitHub URL to start.
              </p>
            )}

            {deployments.map((deployment) => (
              <button
                key={deployment.id}
                className={`deployment-card ${
                  effectiveSelectedDeploymentId === deployment.id
                    ? "active"
                    : ""
                }`}
                onClick={() => selectDeployment(deployment.id)}
                type="button"
              >
                <div className="deployment-main-row">
                  <p>{deployment.name}</p>
                  <span
                    className={`status ${deployment.status} ${
                      animatedStatusIds.has(deployment.id)
                        ? "status-changed"
                        : ""
                    }`}
                  >
                    {statusLabel(deployment.status)}
                  </span>
                </div>
                <p className="deployment-meta">
                  {formatTime(deployment.created_at)}
                </p>
                <p className="deployment-meta">{deployment.id}</p>
              </button>
            ))}
          </div>
        </aside>

        <section className="panel logs">
          <div className="log-header">
            <div>
              <h2>Live logs</h2>
              <p className="muted">
                {activeDeployment
                  ? `Deployment: ${activeDeployment.name}`
                  : "Select a deployment to view logs"}
              </p>
            </div>

            <div className="log-header-actions">
              {activeDeployment && (
                <span
                  className={`status ${activeDeployment.status} ${
                    animatedStatusIds.has(activeDeployment.id)
                      ? "status-changed"
                      : ""
                  }`}
                >
                  {statusLabel(activeDeployment.status)}
                </span>
              )}

              <div className="deployment-actions">
                {activeDeployment && (
                  <button
                    type="button"
                    className="stop-button"
                    onClick={() =>
                      stopDeploymentMutation.mutate(activeDeployment.id)
                    }
                    disabled={!canStopDeployment}
                  >
                    {stopDeploymentMutation.isPending ? "Stopping..." : "Stop"}
                  </button>
                )}

                {activeDeployment && (
                  <button
                    type="button"
                    className="delete-button"
                    onClick={() =>
                      setDeleteCandidate({
                        id: activeDeployment.id,
                        name: activeDeployment.name,
                      })
                    }
                    disabled={!canDeleteDeployment}
                  >
                    {deleteDeploymentMutation.isPending
                      ? "Deleting..."
                      : "Delete"}
                  </button>
                )}
              </div>
            </div>
          </div>

          {deleteDeploymentMutation.isError && (
            <p className="error">
              {(deleteDeploymentMutation.error as Error).message}
            </p>
          )}

          {activeDeployment?.url && (
            <a
              className="live-link"
              href={activeDeployment.url}
              target="_blank"
              rel="noreferrer"
            >
              Open deployed app
            </a>
          )}

          {activeDeployment && activeDeployment.env_vars.length > 0 && (
            <div className="secret-preview">
              <p className="muted">Injected secrets</p>
              <div className="secret-list">
                {activeDeployment.env_vars.map((entry) => (
                  <p key={entry.key} className="deployment-meta">
                    {entry.key}={entry.value_masked}
                  </p>
                ))}
              </div>
            </div>
          )}

          <div className="log-stream" ref={logContainerRef}>
            {!effectiveSelectedDeploymentId && (
              <p className="muted">
                Pick a deployment from the left panel to start streaming logs.
              </p>
            )}

            {effectiveSelectedDeploymentId &&
              logLines.length === 0 &&
              !logError && <p className="muted">Waiting for log output...</p>}

            {logLines.map((line, index) => (
              <p key={`${line}-${index}`} className="log-line">
                {line}
              </p>
            ))}

            {logError && <p className="error">{logError}</p>}
          </div>
        </section>
      </section>

      {deleteCandidate && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-confirm-title"
        >
          <div className="modal-card">
            <h3 id="delete-confirm-title">Delete deployment?</h3>
            <p className="muted">
              This permanently removes the deployment record, image, and logs
              for
              <strong> {deleteCandidate.name}</strong>.
            </p>

            <div className="modal-actions">
              <button
                type="button"
                className="modal-cancel-button"
                onClick={() => setDeleteCandidate(null)}
                disabled={deleteDeploymentMutation.isPending}
              >
                Cancel
              </button>
              <button
                type="button"
                className="modal-delete-button"
                onClick={confirmDeleteDeployment}
                disabled={deleteDeploymentMutation.isPending}
              >
                {deleteDeploymentMutation.isPending ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

export default App;
