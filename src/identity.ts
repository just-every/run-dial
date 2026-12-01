import { publicDeploymentConfig } from "./ext/public-config";
import { siteIdentity } from "./site/identity";

const { owner, description } = publicDeploymentConfig;
export const identity = {
  ...siteIdentity,
  ...(owner ? { deployment: owner.name, purpose: `{deployment} · ${description}` } : {}),
};
