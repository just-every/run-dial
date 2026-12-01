import { withEditorLeaf } from "../core/features/editor/editor-leaf";
import { createFileRoute } from "@tanstack/react-router";
import { SignInPage } from "../core/features/operators/ui/sign-in-page";
import { loadSigninOptions } from "../core/app/loaders";

export const Route = createFileRoute('/signin')({
  validateSearch: (search: Record<string, unknown>): { login_hint?: string; next?: string; returnTo?: string } => ({
    login_hint: typeof search.login_hint === "string" ? search.login_hint : undefined,
    next: typeof search.next === "string" ? search.next : undefined,
    returnTo: typeof search.returnTo === "string" ? search.returnTo : undefined,
  }),
  loaderDeps: ({ search }) => ({ loginHint: search.login_hint, destination: search.next ?? search.returnTo }),
  loader: ({ deps }) => loadSigninOptions({ data: deps }),
  component: withEditorLeaf(SignIn),
});
function SignIn() { return <SignInPage options={Route.useLoaderData()} />; }
