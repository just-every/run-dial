// Chromium assigns each extension an isolated origin and HTTPS identity callback.
export const extensionCallback = /^https:\/\/([a-p]{32})\.chromiumapp\.org\/dial$/;
export const extensionOrigin = /^chrome-extension:\/\/([a-p]{32})$/;
export const offerScope = "offered-times:write" as const;

export function extensionRequestMethod(path: string) {
  switch (path) {
    case "/api/oauth/token":
    case "/api/v1/offered-times": return "POST";
    case "/api/v1/offered-times/events":
    case "/api/v1/availability": return "GET";
  }
}
