import type { RecommendationResult } from "../recommendation";

export type SummaryInput = {
  /** Human readable day, for example "Wednesday 9 December". Built by the caller. */
  dayLabel: string;
  recommendation: RecommendationResult;
};

export type SummaryOutput = {
  headline: string;
  bullets: string[];
  recommendedWindow: { start: string; end: string } | null;
  provider: "rules";
};

/**
 * Seam for how summary text is produced. Only the rule-based provider exists. The result may
 * be returned directly or as a promise so another provider could be added later.
 */
export interface SummaryProvider {
  summarize(input: SummaryInput): SummaryOutput | Promise<SummaryOutput>;
}
