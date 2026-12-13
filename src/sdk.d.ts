export interface EnvShieldClient {
  queueSummary(): Promise<{ waitingCount: number, averageWaitMinutes: number }>
  razorpayPaymentStatus(id: string): Promise<{
    status: "created" | "authorized" | "captured" | "refunded" | "failed"
  }>
  githubRateLimit(): Promise<{ limit: number, remaining: number, resetAt: number }>
  githubIdentity(): Promise<{ accountType: "User" | "Organization" | "Bot" }>
  sessionStatus(): Promise<{
    id: string, project: string, agent: string, expires: number, operations: string[],
    revision: number, remaining: { session: number, minute: number, daily: number, budget: number }
  }>
}
export function createEnvShieldClient(options?: {
  sessionFile?: string, port?: number
}): Readonly<EnvShieldClient>
