import {
  wrapLanguageModel,
  type LanguageModel,
  type PrepareStepFunction,
  type StopCondition,
  type Tool,
  type ToolExecutionOptions,
  type ToolSet,
} from "ai";
import type { JSONValue } from "ai";

export const TOOL_CALL_LIMIT_USER_MESSAGE =
  "Tool access is exhausted for this turn, so this answer uses only the information already gathered.";

export const TOOL_CALL_LIMIT_TOOL_RESULT_MESSAGE =
  "You are out of tool calls this turn. Do not attempt another tool call in this response. Continue using the information already gathered. If more tool calls are necessary, ask the user to send another message to continue with a fresh tool-call budget.";

const TOOL_CALL_LIMIT_RESULT_TYPE = "tool-call-limit";

const MAX_RESERVED_TOOL_CALLS = 3;

const TOOL_CALLS_RESERVED_MESSAGE =
  "No reading calls are left this turn. The last calls are kept for offering a change. " +
  "If the user asked for one, offer it now with what you already know and leave out anything unclear. Otherwise answer from what you have.";

type BudgetToolResultOutput =
  { type: "text"; value: string } | { type: "json"; value: JSONValue };

const TOOL_CALL_LIMIT_MODEL_INSTRUCTION =
  "The tool-call budget is now exhausted for this turn. Do not attempt another tool call. " +
  "Continue the task and give the user the best final answer using the information already gathered. " +
  "If the available information is incomplete and more tool calls would materially improve the answer, ask the user to send another message to continue with a fresh tool-call budget. " +
  "Do not discard useful progress.";

export function buildToolBudgetInstruction(maxToolSteps: number): string {
  return (
    `TOOL BUDGET: You have up to ${maxToolSteps} tool-call attempts this turn. ` +
    "After the final allowed call, tool execution is disabled and you must answer from the results already gathered. " +
    "If the remaining work genuinely needs more tools, ask the user to send another message to continue with a fresh budget."
  );
}

export interface ToolBudgetControls {
  stopWhen: StopCondition<ToolSet>;
  prepareStep: PrepareStepFunction<ToolSet>;
  tools: ToolSet;
}

interface ToolBudget {
  remainingToolCalls: number;
  exhausted: boolean;
  reserved: number;
  reserve: number;
  offersChange: (toolName: string) => boolean;
}

/**
 * Once the files are listed, the last calls are kept for offering a change,
 * until one is offered. Otherwise a vague library is read note by note until
 * none are left.
 */
export function buildToolBudgetControls(
  maxToolSteps: number,
  tools: ToolSet,
  offersChange: (toolName: string) => boolean = () => false,
): ToolBudgetControls {
  const budget: ToolBudget = {
    remainingToolCalls: maxToolSteps,
    exhausted: false,
    reserved: 0,
    reserve: Math.min(MAX_RESERVED_TOOL_CALLS, Math.floor(maxToolSteps / 3)),
    offersChange,
  };
  const safetyStepLimit = maxToolSteps + 3;

  return {
    tools: wrapToolsWithBudget(tools, budget),
    stopWhen: ({ steps }) => steps.length >= safetyStepLimit,
    prepareStep: ({ model, instructions }) => {
      if (!budget.exhausted) return undefined;

      const limitInstruction = {
        role: "system",
        content: TOOL_CALL_LIMIT_MODEL_INSTRUCTION,
      } as const;

      const nextInstructions =
        typeof instructions === "string"
          ? `${instructions}\n\n${TOOL_CALL_LIMIT_MODEL_INSTRUCTION}`
          : [
              ...(Array.isArray(instructions)
                ? instructions
                : instructions
                  ? [instructions]
                  : []),
              limitInstruction,
            ];

      // keep schemas in the request: the OpenRouter adapter omits tool_choice
      // entirely when activeTools is empty. tool_choice "none" goes to the
      // provider through the model rather than the step, because the SDK throws
      // ToolChoiceViolationError when a step's toolChoice is ignored, and some
      // models do ignore it. the execution wrapper rejects those calls instead
      if (typeof model === "string") {
        return { toolChoice: "none", instructions: nextInstructions };
      }
      return {
        model: withProviderToolChoiceNone(model),
        instructions: nextInstructions,
      };
    },
  };
}

function withProviderToolChoiceNone(
  model: Exclude<LanguageModel, string>,
): LanguageModel {
  return wrapLanguageModel({
    model,
    middleware: {
      transformParams: async ({ params }) => ({
        ...params,
        toolChoice: { type: "none" },
      }),
    },
  });
}

interface ToolCallLimitResult {
  type: typeof TOOL_CALL_LIMIT_RESULT_TYPE;
  message: string;
  attemptedTool: string;
  remainingToolCalls: number;
}

function makeToolCallLimitResult(
  toolName: string,
  remainingToolCalls = 0,
): ToolCallLimitResult {
  return {
    type: TOOL_CALL_LIMIT_RESULT_TYPE,
    message: remainingToolCalls
      ? TOOL_CALLS_RESERVED_MESSAGE
      : TOOL_CALL_LIMIT_TOOL_RESULT_MESSAGE,
    attemptedTool: toolName,
    remainingToolCalls,
  };
}

function isToolCallLimitResult(output: unknown): output is ToolCallLimitResult {
  return (
    !!output &&
    typeof output === "object" &&
    (output as { type?: unknown }).type === TOOL_CALL_LIMIT_RESULT_TYPE
  );
}

function toDefaultModelOutput(output: unknown): BudgetToolResultOutput {
  return typeof output === "string"
    ? { type: "text", value: output }
    : { type: "json", value: (output ?? null) as JSONValue };
}

function wrapToolsWithBudget(
  tools: ToolSet,
  budget: ToolBudget,
): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).map(([toolName, originalTool]) => [
      toolName,
      wrapToolWithBudget(toolName, originalTool, budget),
    ]),
  ) as ToolSet;
}

function wrapToolWithBudget(
  toolName: string,
  originalTool: Tool,
  budget: ToolBudget,
): Tool {
  const originalExecute = originalTool.execute;
  if (!originalExecute) return originalTool;

  return {
    ...originalTool,
    execute: (input: unknown, options: ToolExecutionOptions<unknown>) => {
      if (budget.remainingToolCalls <= 0) {
        budget.exhausted = true;
        return makeToolCallLimitResult(toolName);
      }
      if (
        budget.remainingToolCalls <= budget.reserved &&
        !budget.offersChange(toolName)
      )
        return makeToolCallLimitResult(toolName, budget.remainingToolCalls);

      if (toolName === "listFiles") budget.reserved = budget.reserve;
      budget.remainingToolCalls -= 1;
      if (budget.remainingToolCalls === 0) budget.exhausted = true;
      const result = originalExecute.call(originalTool, input, options);
      if (budget.offersChange(toolName))
        void Promise.resolve(result).then(
          () => (budget.reserved = 0),
          () => {},
        );
      return result;
    },
    toModelOutput: async ({ toolCallId, input, output }) => {
      if (isToolCallLimitResult(output)) {
        return { type: "text", value: output.message };
      }

      if (originalTool.toModelOutput) {
        return originalTool.toModelOutput({ toolCallId, input, output });
      }

      return toDefaultModelOutput(output);
    },
  } as Tool;
}

export function isToolCallLimitFinish(
  finishReason: string | undefined,
  toolCallCount: number,
  maxToolSteps: number,
): boolean {
  return finishReason === "tool-calls" && toolCallCount >= maxToolSteps;
}

export function appendToolCallLimitMessage(reply: string): {
  reply: string;
  delta: string;
} {
  const delta = `${reply.trim() ? "\n\n" : ""}${TOOL_CALL_LIMIT_USER_MESSAGE}`;
  return {
    reply: `${reply.trimEnd()}${delta}`,
    delta,
  };
}
