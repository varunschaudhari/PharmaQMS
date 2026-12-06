import { z } from 'zod';

// PLT-3: `credential` is the tenant-configured fresh re-auth factor — password today; PIN is a
// documented future extension (see server esign.config.ts).
export const signatureChallengeRequestSchema = z.object({
  credential: z.string().min(1, 'credential is required'),
});
export type SignatureChallengeRequest = z.infer<typeof signatureChallengeRequestSchema>;
