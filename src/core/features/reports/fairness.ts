import type { RoundRobinRepository } from "../teams";
import { fairnessDefinition, type FairnessDays } from "./fairness-contract";

function fromDate(days: FairnessDays, asOf: string) {
  return new Date(Date.parse(asOf) - days * 86_400_000).toISOString();
}

export class FairnessReport {
  constructor(private readonly pools: RoundRobinRepository) {}

  async summary(poolId: string, days: FairnessDays, asOf: string) {
    const reset = await this.pools.resetAt(poolId, asOf);
    const from = fromDate(days, asOf);
    const hosts = await this.pools.balances(poolId, { from, asOf, resetAt: reset?.at ?? null });
    if (!hosts.length) return null;
    const total = hosts.reduce((count, host) => count + host.assignedCount, 0);
    const totalWeight = hosts.reduce((weight, host) => weight + host.weight, 0);
    return {
      poolId, days, from, asOf, reset, total, definition: fairnessDefinition,
      hosts: hosts.map(host => {
        const targetShare = host.weight / totalWeight;
        const targetCount = total * host.weight / totalWeight;
        return { ...host, targetShare, targetCount, shortfall: targetCount - host.assignedCount };
      }),
    };
  }

  async bookings(poolId: string, hostId: string, days: FairnessDays, asOf: string, offset: number, limit: number) {
    const reset = await this.pools.resetAt(poolId, asOf);
    return this.pools.bookings(poolId, hostId, { from: fromDate(days, asOf), asOf, resetAt: reset?.at ?? null }, offset, limit);
  }
}
