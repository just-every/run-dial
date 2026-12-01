import { ulid } from "ulid";
import type { SchedulingHost } from "../../shared/scheduling-host";
import { upsertProfile } from "./profile-writes";

export type FocusAreaInput = { label: string };
export type SocialProofInput = { quote: string; attribution: string };
export type ProfileInput = {
  handle: string;
  name: string;
  title: string;
  biography: string;
  timezone: string;
  focusAreas: FocusAreaInput[];
  socialProof: SocialProofInput[];
};

export type ProfileRecord = ProfileInput & SchedulingHost & { id: string; createdAt: string; updatedAt: string; avatarKey?: string | null; avatarContentType?: string | null };

export class HostProfileRepository {
  private readonly binding: D1Database;

  constructor(binding: D1Database) {
    this.binding = binding;
  }

  get(): Promise<ProfileRecord | undefined> { return this.read("calendar_free_host_id IS ?", null); }

  getForHost(id?: string | null) { return this.read("calendar_free_host_id IS ?", id ?? null); }

  getByHandle(handle: string) { return this.read("handle = ?", handle); }

  private async read(filter: string, value: string | null): Promise<ProfileRecord | undefined> {
    const parentId = `SELECT id FROM scheduling_host_profiles WHERE ${filter}`;
    const [parent, areas, proof] = await this.binding.batch([
      this.binding.prepare(`SELECT id, handle, name, title, biography, timezone, created_at AS createdAt, updated_at AS updatedAt, avatar_key AS avatarKey, avatar_content_type AS avatarContentType, calendar_free_host_id AS calendarFreeHostId FROM scheduling_host_profiles WHERE ${filter}`).bind(value),
      this.binding.prepare(`SELECT label FROM profile_focus_areas WHERE profile_id = (${parentId}) ORDER BY position`).bind(value),
      this.binding.prepare(`SELECT quote, attribution FROM social_proof_entries WHERE profile_id = (${parentId}) ORDER BY position`).bind(value),
    ]);
    const profile = parent.results[0] as Omit<ProfileRecord, "focusAreas" | "socialProof"> | undefined;
    if (!profile) return undefined;
    const { calendarFreeHostId, ...details } = profile;
    return {
      ...details,
      ...(calendarFreeHostId ? { calendarFreeHostId } : {}),
      focusAreas: areas.results as FocusAreaInput[],
      socialProof: proof.results as SocialProofInput[],
    };
  }

  async setAvatar(previousKey: string | null, key: string | null, contentType: string | null, uploadId: string | null = null) {
    const now = new Date().toISOString();
    const [result] = await this.binding.batch([
      this.binding.prepare("UPDATE host_profiles SET avatar_key = ?, avatar_content_type = ?, updated_at = ? WHERE singleton_key = 'default' AND avatar_key IS ? AND (? IS NULL OR EXISTS (SELECT 1 FROM avatar_object_deletions WHERE object_key = ? AND id = ?))").bind(key, contentType, now, previousKey, key, key, uploadId),
      this.binding.prepare("INSERT OR IGNORE INTO avatar_object_deletions(id,object_key,created_at,updated_at) SELECT ?,?,?,? WHERE changes() = 1 AND ? IS NOT NULL").bind(ulid(), previousKey, now, now, previousKey),
      this.binding.prepare("DELETE FROM avatar_object_deletions WHERE object_key = ? AND id = ? AND object_key = (SELECT avatar_key FROM host_profiles WHERE singleton_key = 'default')").bind(key, uploadId),
    ]);
    return result.meta.changes === 1;
  }

  async enqueueAvatarDeletion(key: string) {
    const now = new Date().toISOString();
    const id = ulid();
    await this.binding.prepare("INSERT INTO avatar_object_deletions(id,object_key,created_at,updated_at) VALUES (?,?,?,?)").bind(id, key, now, now).run();
    return id;
  }

  async pendingAvatarDeletions() {
    return (await this.binding.prepare("SELECT id, object_key FROM avatar_object_deletions WHERE object_key IS NOT (SELECT avatar_key FROM host_profiles WHERE singleton_key='default') ORDER BY created_at").all<{ id: string; object_key: string }>()).results;
  }

  async claimAvatarDeletion(key: string, observedId: string | null = null) {
    // Each cleanup attempt replaces the upload/previous cleanup token. An upload
    // that loses its token can no longer publish this object as the current avatar.
    const id = ulid();
    const result = await this.binding.prepare("UPDATE avatar_object_deletions SET id = ?, updated_at = ? WHERE object_key = ? AND (? IS NULL OR id = ?) AND object_key IS NOT (SELECT avatar_key FROM host_profiles WHERE singleton_key = 'default')")
      .bind(id, new Date().toISOString(), key, observedId, observedId).run();
    return result.meta.changes === 1 ? id : undefined;
  }

  async finishAvatarDeletion(key: string, id: string) {
    await this.binding.prepare("DELETE FROM avatar_object_deletions WHERE object_key = ? AND id = ?").bind(key, id).run();
  }

  async upsert(input: ProfileInput): Promise<ProfileRecord> {
    await upsertProfile(this.binding, input);
    const result = await this.get();
    if (!result) throw new Error("Host profile was not persisted");
    return result;
  }
}
