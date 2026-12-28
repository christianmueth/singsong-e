/**
 * Server-side model calls for the timeline's AI routes (part-generate and the public try page).
 *
 * Which model does what: planning a song (plan, arrange) is a few calls that shape everything after,
 * so it can use a stronger model (OPENAI_PLAN_MODEL) while the many note-writing calls use
 * OPENAI_PART_MODEL. Both fall back to OPENAI_MODEL, then gpt-4o-mini.
 * scripts/compare-models.ts measures models on the same prompts to help choose.
 */
import { callLLMResult } from "@/lib/aiClient";

export type Task = "plan" | "part";
type Messages = Parameters<typeof callLLMResult>[0];

const modelFor = (task: Task) => (task === "plan" ? process.env.OPENAI_PLAN_MODEL : process.env.OPENAI_PART_MODEL)?.trim() || undefined;

/** Calls the model with a strict schema; some models or providers reject that, so retry once in plain JSON mode. */
export async function ask(messages: Messages, schema: unknown, temperature: number, task: Task, timeoutMs = 55_000) {
  const model = modelFor(task);
  let result = await callLLMResult(messages, 6000, temperature, { guidedJson: schema, timeoutMs, model });
  if (!result.ok && result.reason === "HTTP_ERROR" && result.httpStatus === 400) {
    result = await callLLMResult(messages, 6000, 1, { responseFormat: { type: "json_object" }, timeoutMs, model });
  }
  return result;
}
