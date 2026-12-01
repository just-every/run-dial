import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { ianaTimeZoneSchema } from "../../shared/scheduling";
import { validate } from "../../shared/validation";
import { scheduleWindowsSchema } from "../availability";
import { toPublicProfile } from "./public";

const handleSchema = z.object({ handle: z.string().regex(/^[a-z0-9-]+$/).max(80) });
const profileSchema = z.object({
  handle: z.string().regex(/^[a-z0-9-]+$/).max(80),
  name: z.string().min(1).max(120),
  title: z.string().min(1).max(180),
  biography: z.string().min(1).max(2000),
  timezone: ianaTimeZoneSchema,
  focusAreas: z.array(z.object({ label: z.string().min(1).max(40) })).max(6),
  socialProof: z.array(z.object({ quote: z.string().min(1).max(280), attribution: z.string().min(1).max(120) })).max(3),
});

const calendarFreeHostSchema = profileSchema.omit({ focusAreas: true, socialProof: true }).extend({ windows: scheduleWindowsSchema }).strict();
const hostIdSchema = z.object({ id: z.string().length(26) });

export const hostProfileRoutes = new Hono<AppEnvironment>()
    .get("/api/public/profiles/:handle", validate("param", handleSchema), async (context) => {
      const profile = await context.get("services").hostProfile.getPublicProfile(context.req.valid("param").handle);
      if (!profile) return apiError(context, 404, "profile_not_found", "The requested public profile does not exist.");
      return context.json({ profile: toPublicProfile(profile), eventTypes: await context.get("services").eventTypes.listPublicListedEventTypes(profile) });
    })
    .get("/api/public/home/profile", async (context) => {
      const profile = await context.get("services").hostProfile.getProfile();
      return profile
        ? context.json({ profile: toPublicProfile(profile), eventTypes: await context.get("services").eventTypes.listPublicListedEventTypes() })
        : apiError(context, 404, "profile_not_found", "The public profile has not been configured.");
    })
    .get("/api/app/profile", async (context) => {
      const profile = await context.get("services").hostProfile.getProfile();
      return context.json(profile ?? null);
    })
    .patch("/api/app/profile", validate("json", profileSchema), async (context) => {
      try {
        return context.json(await context.get("services").hostProfile.saveProfile(context.req.valid("json")));
      } catch (error) {
        if (String(error).includes("team_page_namespace_in_use")) {
          return apiError(context, 409, "team_page_namespace_in_use", 'The handle "team" is in use by your team booking pages. Choose another personal handle.');
        }
        if (error instanceof Error && error.message.includes("host_handle_taken")) return apiError(context, 409, "host_handle_taken", "This booking handle is already in use.");
        throw error;
      }
    })
    .get("/api/app/calendar-free-hosts", async context => context.json(await context.get("services").calendarFreeHosts.list()))
    .post("/api/app/calendar-free-hosts", validate("json", calendarFreeHostSchema), async context => {
      const result = await context.get("services").calendarFreeHosts.save(context.req.valid("json"));
      return result.kind === "saved" ? context.json(result.host, 201) : apiError(context, 409, "host_handle_taken", "This booking handle is already in use.");
    })
    .put("/api/app/calendar-free-hosts/:id", validate("param", hostIdSchema), validate("json", calendarFreeHostSchema), async context => {
      const result = await context.get("services").calendarFreeHosts.save(context.req.valid("json"), context.req.valid("param").id);
      if (result.kind === "saved") return context.json(result.host);
      return result.kind === "not_found" ? apiError(context, 404, "host_not_found", "This host does not exist.") : apiError(context, 409, "host_handle_taken", "This booking handle is already in use.");
    });
