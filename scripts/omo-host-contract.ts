/**
 * What index.ts relies on when omo (senpi) hosts it, written as structural
 * types. scripts/check-omo-senpi.mjs assigns senpi's real `ExtensionAPI` to
 * `OmoHostContract`; a senpi release that renames an event field, drops a
 * context member, or changes a handler's return contract fails that check.
 *
 * index.ts itself is typed against pi's API, whose full surface differs from
 * senpi's, so the entry cannot be assigned to senpi's API wholesale. This file
 * names only the slice the omo path of index.ts touches.
 *
 * Function-typed properties (not methods) keep strictFunctionTypes on, so
 * handler events and contexts are compared contravariantly.
 */
import type { ExtensionAPI } from "@code-yeongyu/senpi";

type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

interface HostTheme {
	readonly colors: Readonly<Record<"userMessageBg" | "toolErrorBg" | "accent" | "warning" | "error", unknown>>;
	// Methods on purpose: senpi types colours concretely, this contract treats them as opaque.
	style(text: string, options: { fg?: unknown; bg?: unknown; bold?: boolean }): string;
	fg(color: "accent" | "warning" | "error" | "dim" | "muted", text: string): string;
	bg(color: "selectedBg", text: string): string;
	bold(text: string): string;
}

interface HostContext {
	readonly model: { readonly provider: string; readonly id: string } | undefined;
	readonly mode: string;
	readonly ui: {
		readonly theme: HostTheme;
		readonly notify: (message: string, type?: "info" | "warning" | "error") => void;
		readonly setStatus: (key: string, text: string | undefined) => void;
		// The TUI picker; existence only.
		custom(...args: never[]): unknown;
	};
}

/** The omo shape of before_agent_start that index.ts handles: no `messageType`, user turns flagged by `trigger`. */
interface HostBeforeAgentStartEvent {
	readonly prompt: string;
	readonly trigger: "prompt" | "delivery" | "extension";
	readonly preview?: boolean;
	readonly systemPrompt: string;
	readonly systemPromptOptions: { readonly sections?: Record<string, string> };
}

type Handler<E, R = void> = (event: E, ctx: HostContext) => R | Promise<R>;

export interface OmoHostContract {
	readonly on: {
		(
			event: "before_agent_start",
			handler: Handler<HostBeforeAgentStartEvent, { systemPrompt?: string } | undefined>,
			options?: { readonly runLast?: boolean; readonly previewSafe?: boolean },
		): unknown;
		(event: "before_provider_request", handler: Handler<{ readonly payload: unknown }, unknown>): unknown;
		(event: "thinking_level_select", handler: Handler<{ readonly level: ThinkingLevel }>): unknown;
		(event: "model_select", handler: Handler<unknown>): unknown;
		(event: "session_start", handler: Handler<unknown>): unknown;
		(event: "session_shutdown", handler: Handler<unknown>): unknown;
	};
	readonly registerCommand: (
		name: string,
		options: {
			description?: string;
			getArgumentCompletions?: (prefix: string) => { value: string; label: string }[] | null;
			handler: (args: string, ctx: HostContext) => Promise<void>;
		},
	) => void;
	readonly getThinkingLevel: () => ThinkingLevel;
	readonly setThinkingLevel: (level: ThinkingLevel) => void;
}

declare const senpi: ExtensionAPI;
export const contract: OmoHostContract = senpi;
