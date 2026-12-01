import { z } from "zod";

export const roundRobinPriorities = ["low", "medium", "high", "top"] as const;

export const roundRobinSchema = z.object({
  mode: z.enum(["availability", "equal_distribution"]),
  hosts: z.array(z.object({
    hostId: z.string().regex(/^[0-9A-Z]{26}$/),
    priority: z.enum(roundRobinPriorities),
    weight: z.number().int().min(1).max(100).default(1),
  }).strict()).min(2).max(300),
}).strict().refine(pool => new Set(pool.hosts.map(host => host.hostId)).size === pool.hosts.length, {
  path: ["hosts"], message: "Choose distinct hosts.",
});

export type RoundRobinSettings = z.infer<typeof roundRobinSchema>;
