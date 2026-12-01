import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError, readLimitedBody } from "../../shared/http";
import { avatarTypes, matchesAvatarType } from "../host-profile";
import { brandMarkBytes } from "./brand-limits";
import { SiteLookError } from "./service";
import { paletteRoles } from "./stored";

const colour = z.string().regex(/^(?:#[0-9a-fA-F]{6})?$/).transform(value => value.toLowerCase());
const fields = z.object({
  version: z.string().min(1).max(128),
  look: z.enum(["site", "plain"]),
  background: colour,
  ink: colour,
  accent: colour,
  buttonInk: colour,
  bookingButtonText: z.string().trim().max(60),
  removeLogo: z.literal("on").optional(),
  logo: z.instanceof(File).optional(),
}).strict().refine(value => !(value.logo && value.removeLogo));

export const brandSettingsRoute = new Hono<AppEnvironment>()
  .put("/api/app/site-look/brand", async context => {
    const request = context.req.raw;
    const contentType = request.headers.get("content-type") ?? "";
    const body = await readLimitedBody(request, brandMarkBytes + 4096);
    const tooLarge = () => apiError(context, 413, "brand_logo_too_large", `The workspace logo must be at most ${brandMarkBytes / 1000} KB.`);
    if (!body) return tooLarge();

    const form = contentType.startsWith("multipart/form-data;")
      ? await new Response(new Uint8Array(body), { headers: { "content-type": contentType } }).formData().catch(() => null)
      : null;
    const parsed = fields.safeParse(form && Object.fromEntries(form));
    if (!parsed.success || !form || [...form.keys()].length !== new Set(form.keys()).size) {
      return apiError(context, 400, "brand_settings_invalid", "Use six-digit hex colours and a booking button label of up to 60 characters.");
    }
    const settings = parsed.data;
    const colours = Object.fromEntries(paletteRoles.filter(role => settings[role]).map(role => [role, settings[role]]));
    let logo: { bytes: Uint8Array; contentType: string } | null | undefined = settings.removeLogo ? null : undefined;
    if (settings.logo) {
      if (settings.logo.size > brandMarkBytes) return tooLarge();
      const contentType = settings.logo.type;
      const bytes = new Uint8Array(await settings.logo.arrayBuffer());
      if (!avatarTypes.includes(contentType) || !matchesAvatarType(bytes, contentType)) {
        return apiError(context, 415, "brand_logo_invalid", "Choose a valid JPEG, PNG, WebP or AVIF logo.");
      }
      logo = { bytes, contentType };
    }
    try {
      return context.json(await context.get("services").siteLook.saveBrand({
        version: settings.version, look: settings.look, colours, bookingButtonText: settings.bookingButtonText, logo,
      }));
    } catch (error) {
      if (error instanceof SiteLookError) return apiError(context, error.status, error.code, error.message);
      throw error;
    }
  });
