export type DeploymentStatus =
  | "pending"
  | "building"
  | "deploying"
  | "running"
  | "failed"
  | "stopped";

export type Deployment = {
  id: string;
  name: string;
  git_url: string | null;
  status: DeploymentStatus;
  image_tag: string | null;
  container_id: string | null;
  url: string | null;
  env_vars: Array<{ key: string; value_masked: string }>;
  created_at: string;
};

type DeploymentCreateResponse = {
  id: string;
};

async function parseResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `Request failed with ${response.status}`);
  }

  return (await response.json()) as T;
}

export async function fetchDeployments(): Promise<Deployment[]> {
  const response = await fetch("/deployments");
  return parseResponse<Deployment[]>(response);
}

export async function fetchDeploymentById(id: string): Promise<Deployment> {
  const response = await fetch(`/deployments/${id}`);
  return parseResponse<Deployment>(response);
}

export async function createDeployment(
  gitUrl: string,
  name: string,
  envVars: Record<string, string>,
): Promise<DeploymentCreateResponse> {
  const response = await fetch("/deployments", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      git_url: gitUrl,
      name,
      env_vars: envVars,
    }),
  });

  return parseResponse<DeploymentCreateResponse>(response);
}

export async function stopDeployment(
  id: string,
): Promise<{ id: string; status: string }> {
  const response = await fetch(`/deployments/${id}/stop`, {
    method: "POST",
  });

  return parseResponse<{ id: string; status: string }>(response);
}

export async function deleteDeployment(
  id: string,
): Promise<{ id: string; status: string }> {
  const response = await fetch(`/deployments/${id}`, {
    method: "DELETE",
  });

  return parseResponse<{ id: string; status: string }>(response);
}
