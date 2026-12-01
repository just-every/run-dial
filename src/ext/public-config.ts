/**
 * Buyer-owned browser-safe configuration. This is the source of public identity,
 * theme, and privacy settings; the booking link is derived from the persisted profile.
 */
import { publicDeploymentConfigSchema } from "../core/shared/config";
import deploymentBrand from "./deployment-brand.json";
import publicBrand from "./public-brand.json";

export const publicDeploymentConfig = publicDeploymentConfigSchema.parse({ ...deploymentBrand, ...publicBrand });
