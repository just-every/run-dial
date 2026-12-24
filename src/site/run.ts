import type { RunData } from "../base/run-site";
export const run: RunData = {
  name: "Dial", repository: "https://github.com/just-every/run-dial",
  clone: "npx -y @runeditrun/rer dev just-every/run-dial", folder: "run-dial",
  requirements: "Needs Git on macOS, Linux or Windows with WSL2. rer selects the pinned Node and pnpm automatically.",
  licence: "MIT", docs: true,
  hosted: [{
    title: "Take bookings online",
    body: "This copy is for trying Dial: nobody else can open it and it sends no email. To take bookings, deploy it to your own Cloudflare account (paid plan, about $5 a month) and connect a mail sender.",
    href: "https://run-dial.com/docs/install", action: "Read how to deploy",
  }],
};
