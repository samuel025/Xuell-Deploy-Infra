const CADDY_ROUTES_PATH = "/config/apps/http/servers/srv0/routes";

function isDeploymentRoute(route: any, deploymentId: string) {
  const hostMatch = Array.isArray(route?.match)
    ? route.match.some(
        (matcher: any) =>
          Array.isArray(matcher?.host) &&
          matcher.host.includes(`${deploymentId}.localhost`),
      )
    : false;

  const pathMatch = Array.isArray(route?.match)
    ? route.match.some(
        (matcher: any) =>
          Array.isArray(matcher?.path) &&
          matcher.path.some((value: string) =>
            value.includes(`/${deploymentId}`),
          ),
      )
    : false;

  return hostMatch || pathMatch;
}

export async function addCaddyRoute(deploymentId: string, _port: number) {
  const caddyAdmin = new URL(
    process.env.CADDY_ADMIN_URL ?? "http://localhost:2019",
  );

  const route = {
    match: [{ host: [`${deploymentId}.localhost`] }],
    handle: [
      {
        handler: "reverse_proxy",
        upstreams: [{ dial: `${deploymentId}:3000` }],
      },
    ],
  };

  const response = await fetch(`${caddyAdmin.origin}${CADDY_ROUTES_PATH}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: caddyAdmin.origin,
    },
    body: JSON.stringify(route),
  });

  if (!response.ok) {
    throw new Error(`Caddy API error: ${await response.text()}`);
  }
}

export async function removeCaddyRoute(deploymentId: string) {
  const caddyAdmin = new URL(
    process.env.CADDY_ADMIN_URL ?? "http://localhost:2019",
  );

  const routesResponse = await fetch(
    `${caddyAdmin.origin}${CADDY_ROUTES_PATH}`,
    {
      headers: {
        Origin: caddyAdmin.origin,
      },
    },
  );

  if (!routesResponse.ok) {
    throw new Error(`Caddy API error: ${await routesResponse.text()}`);
  }

  const routes = (await routesResponse.json()) as any[];
  const indexes = routes
    .map((route, index) => ({ route, index }))
    .filter(({ route }) => isDeploymentRoute(route, deploymentId))
    .map(({ index }) => index)
    .sort((a, b) => b - a);

  for (const index of indexes) {
    const deleteResponse = await fetch(
      `${caddyAdmin.origin}${CADDY_ROUTES_PATH}/${index}`,
      {
        method: "DELETE",
        headers: {
          Origin: caddyAdmin.origin,
        },
      },
    );

    if (!deleteResponse.ok && deleteResponse.status !== 404) {
      throw new Error(`Caddy API error: ${await deleteResponse.text()}`);
    }
  }
}
