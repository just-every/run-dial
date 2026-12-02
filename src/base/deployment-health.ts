// rer deploy compares this body with what it just deployed
// (modules/deploy-kit/health-request.mjs). The deploy kit sets the bindings:
// RER_DEPLOY_VERSION is the released version (the checkout's package.json
// version) the deployed build was made from.
type DeploymentBindings = { RER_DEPLOY_SOURCE?: string, RER_DEPLOY_FINGERPRINT?: string, RER_DEPLOY_VERSION?: string, RER_VERSION?: { id: string } }

/** The /health body that proves which deployment answered, and which released version it runs. Missing bindings are null. */
export function deploymentHealth(env: DeploymentBindings) {
  return {
    ok: true as const,
    version: env.RER_DEPLOY_VERSION ?? null,
    deployment: {
      sourceSha: env.RER_DEPLOY_SOURCE ?? null,
      fingerprint: env.RER_DEPLOY_FINGERPRINT ?? null,
      versionId: env.RER_VERSION?.id ?? null,
    },
  }
}
