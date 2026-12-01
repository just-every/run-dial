export const apiAccessPage = "/app/api-access";

export function isApiAccessPage(path: string) {
  return path === apiAccessPage || path === `${apiAccessPage}/`;
}
