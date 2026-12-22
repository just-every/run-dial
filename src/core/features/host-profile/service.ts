import type { Owned } from "../../shared/people-sql";
import type { PeopleRepository } from "./people";
import type { HostProfileRepository, ProfileInput } from "./repository";

export class HostProfileService {
  constructor(private readonly repository: HostProfileRepository, readonly people: PeopleRepository) {}

  /** The first person's profile, or the profile of the person an event or booking belongs to. */
  getProfile(of?: Owned) {
    return of?.person ? this.people.get(of.person.id) : this.repository.get();
  }

  /** With a slug, only when that event is this person's own. */
  async getPublicProfile(handle: string, slug?: string) {
    return await this.repository.getByHandle(handle, slug) ?? this.people.byHandle(handle, slug);
  }

  async getHostTimezone(of?: Owned) {
    return (await this.getProfile(of))?.timezone;
  }

  saveProfile(input: ProfileInput) {
    return this.repository.upsert(input);
  }
}
