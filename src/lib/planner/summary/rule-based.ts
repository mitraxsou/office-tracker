import type { Confidence } from "../recommendation";
import type { SummaryInput, SummaryOutput, SummaryProvider } from "./types";

function peopleLabel(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}

const CONFIDENCE_TEXT: Record<Confidence, string> = {
  low: "Confidence is low because few plans overlap or most plans have no set time.",
  medium: "Confidence is medium because several plans overlap in this window.",
  high: "Confidence is high because many plans with a set time overlap in this window.",
};

/**
 * Builds the summary text from engine output with fixed sentence templates.
 * Deterministic: no network, no randomness, no model.
 */
export class RuleBasedSummaryProvider implements SummaryProvider {
  summarize(input: SummaryInput): SummaryOutput {
    const { dayLabel, recommendation } = input;
    const { headcount, perOffice, bestWindow, confidence } = recommendation;

    if (headcount === 0) {
      return {
        headline: `No one you follow has a plan to be in the office on ${dayLabel}.`,
        bullets: ["Plans can change until the day, so check again later."],
        recommendedWindow: null,
        provider: "rules",
      };
    }

    const verb = headcount === 1 ? "plans" : "plan";
    const headline = bestWindow
      ? `${peopleLabel(headcount)} ${verb} to be in the office on ${dayLabel}. The busiest time is ${bestWindow.start} to ${bestWindow.end}.`
      : `${peopleLabel(headcount)} ${verb} to be in the office on ${dayLabel}.`;

    const bullets: string[] = [];
    for (const office of perOffice) {
      bullets.push(`${office.officeName}: ${peopleLabel(office.count)}`);
    }
    if (bestWindow) {
      bullets.push(`Recommended arrival window: ${bestWindow.start} to ${bestWindow.end}.`);
    }
    bullets.push(CONFIDENCE_TEXT[confidence]);

    return {
      headline,
      bullets,
      recommendedWindow: bestWindow ? { ...bestWindow } : null,
      provider: "rules",
    };
  }
}
