import { zValidator } from "@hono/zod-validator";
import type { Context } from "hono";
import { z } from "zod";
import { apiError, fieldIssuesError } from "./http";

type ValidationTarget = "json" | "param" | "query";

/** Converts every trust-boundary validation failure to the shared API envelope. "explain" also says what each field needs. */
export function validate<T extends z.ZodType, Target extends ValidationTarget>(target: Target, schema: T, explain?: "explain") {
  return zValidator(target, schema, (result, context: Context) => {
    if (result.success) return;
    const field = (issue: { path: PropertyKey[] }) => issue.path.join(".") || target;
    if (explain) return fieldIssuesError(context, "invalid_request", result.error.issues.map((issue) => ({ field: field(issue),
      message: issue.code === "unrecognized_keys" ? `${field(issue)}: send only its documented fields.` : `${field(issue)}: ${issue.message.replace(/\.$/, "")}.` })));
    return apiError(context, 400, "invalid_request", "The request contains invalid fields.", result.error.issues.map(field));
  });
}
