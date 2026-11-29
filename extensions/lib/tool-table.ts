/**
 * The tool table: each built-in tool call (bash, read, edit, write, grep, find,
 * ls) renders as ONE compact table row - Tool | Command or file | Directory |
 * Result | Time - with the header drawn once per agent run. codemode and every
 * other tool keep whatever `next()` would render, and the expanded view
 * (ctrl+o) falls back to it, so full output and diffs stay one key away.
 *
 * The look follows the session's own gentle-pi conventions: renderShell "self"
 * (no Box background), outputPad applied by the row itself, the per-tool glyph
 * vocabulary replaced by the plain tool name, and only theme roles every
 * gentle-pi theme carries: toolTitle, accent, muted, dim, success, warning,
 * error.
 *
 * Pure formatting lives in the exported functions so tests drive it without a
 * TUI; `createToolTableResolver` wires it into pi.registerToolRenderer.
 */
import { posix } from 'node:path';
import type {
	AgentToolResult,
	ToolRenderResultOptions,
	ToolRendererResolver,
} from '@earendil-works/pi-coding-agent';
import { Container, truncateToWidth, visibleWidth, type Component } from '@earendil-works/pi-tui';

/** The built-in tools that render as table rows. */
export const TABLE_TOOLS = ['bash', 'read', 'edit', 'write', 'grep', 'find', 'ls'] as const;

export type TableToolName = (typeof TABLE_TOOLS)[number];

export function isTableTool(toolName: string): toolName is TableToolName {
	return (TABLE_TOOLS as readonly string[]).includes(toolName);
}

/** The slice of pi's Theme the table needs; a real Theme satisfies it. */
export interface TableTheme {
	fg(role: string, text: string): string;
	bold(text: string): string;
}

/** The structural slice of pi's ToolRenderContext the row reads. */
export interface ToolRowContext {
	toolCallId?: string;
	cwd?: string;
	isPartial?: boolean;
	isError?: boolean;
	expanded?: boolean;
	durationMs?: number | undefined;
	outputPad?: number | undefined;
	args?: Record<string, unknown> | undefined;
}

function asString(value: unknown, fallback = ''): string {
	return typeof value === 'string' ? value : fallback;
}

function record(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

/** Basename of a possibly absolute path, posix separators. */
function basenameOf(path: string): string {
	const parts = path.split('/').filter((part) => part.length > 0);
	return parts.at(-1) ?? path;
}

/**
 * The Command or file cell: bash collapses its command's newlines to "; ",
 * read/edit/write show the file basename (read appends its line range),
 * grep/find show the pattern, ls shows the path.
 */
export function commandCell(toolName: TableToolName, args: Record<string, unknown>): string {
	switch (toolName) {
		case 'bash': {
			const command = asString(args.command).replace(/\r\n/g, '\n');
			return command
				.split('\n')
				.map((line) => line.replace(/\t/g, ' ').trim())
				.filter((line) => line.length > 0)
				.join('; ');
		}
		case 'read': {
			const base = basenameOf(asString(args.path, '...'));
			if (args.offset === undefined && args.limit === undefined) return base;
			const start = typeof args.offset === 'number' ? args.offset : 1;
			const end = typeof args.limit === 'number' ? start + args.limit - 1 : undefined;
			return `${base}:${start}${end === undefined ? '' : `-${end}`}`;
		}
		case 'edit':
		case 'write':
			return basenameOf(asString(args.path, '...'));
		case 'grep':
		case 'find':
			return asString(args.pattern);
		case 'ls':
			return asString(args.path, '.');
	}
}

/** Resolve a tool path argument against cwd and make it relative to cwd. */
function relativeTo(cwd: string, pathArg: string): string {
	const resolved = posix.isAbsolute(pathArg) ? posix.normalize(pathArg) : posix.normalize(posix.join(cwd, pathArg));
	return posix.relative(cwd, resolved);
}

/**
 * The Directory cell: file tools get the file's dirname relative to cwd with a
 * trailing "/" (empty when in cwd); grep/find/ls get their path argument
 * relative to cwd; bash gets nothing.
 */
export function directoryCell(toolName: TableToolName, args: Record<string, unknown>, cwd: string): string {
	const base = cwd || '/';
	switch (toolName) {
		case 'read':
		case 'edit':
		case 'write': {
			const pathArg = asString(args.path);
			if (pathArg.length === 0) return '';
			const resolved = posix.isAbsolute(pathArg) ? posix.normalize(pathArg) : posix.normalize(posix.join(base, pathArg));
			const rel = posix.relative(base, posix.dirname(resolved));
			return rel.length === 0 ? '' : `${rel}/`;
		}
		case 'grep':
		case 'find':
		case 'ls': {
			const pathArg = asString(args.path, '.');
			const rel = relativeTo(base, pathArg);
			return rel.length === 0 ? '' : rel;
		}
		case 'bash':
			return '';
	}
}

export type ResultState = 'running' | 'done' | 'error';

/** Error wins over running; a settled non-error call is done. */
export function resultState(isPartial: boolean, isError: boolean): ResultState {
	if (isError) return 'error';
	return isPartial ? 'running' : 'done';
}

/** Theme role for each result state, as gentle-pi tones its cards. */
export function resultRole(state: ResultState): 'warning' | 'success' | 'error' {
	return state === 'running' ? 'warning' : state === 'done' ? 'success' : 'error';
}

/**
 * The Time cell from durationMs: "0s", "12s" under a minute, "1m03s" past it;
 * empty while the call runs (durationMs undefined).
 */
export function formatDuration(durationMs: number | undefined): string {
	if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) return '';
	const totalSeconds = Math.round(durationMs / 1000);
	if (totalSeconds < 60) return `${totalSeconds}s`;
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return `${minutes}m${String(seconds).padStart(2, '0')}s`;
}

/** Truncate the command column to maxWidth columns with a " …" tail. */
export function truncateCommand(command: string, maxWidth: number): string {
	return truncateToWidth(command, maxWidth, ' …');
}

/** The five cells of one table line, plain text plus the result state. */
export interface RowCells {
	tool: string;
	command: string;
	directory: string;
	result: ResultState;
	time: string;
}

/** Column geometry: two-space gaps, fixed Tool/Result widths, Time as wide as its cell. */
const GAP = 2;
const TOOL_WIDTH = 5; // "write"
const RESULT_WIDTH = 7; // "running"
const MIN_COMMAND_WIDTH = 12;

function fit(styled: string, width: number): string {
	const missing = width - visibleWidth(styled);
	return missing > 0 ? styled + ' '.repeat(missing) : styled;
}

function resultText(state: ResultState): string {
	return state;
}

/**
 * Lay one table line out inside `width` columns and return it styled. The
 * command column absorbs the remaining width (truncated with " …"), the
 * directory column shrinks first when space runs out, and a final
 * ANSI-aware clip guarantees the line never exceeds the width.
 */
export function renderRowLine(cells: RowCells, theme: TableTheme, width: number): string {
	if (width <= 0) return '';
	const timeWidth = Math.max(4, visibleWidth(cells.time)); // "Time"
	let directoryWidth = visibleWidth(cells.directory);
	const fixed = TOOL_WIDTH + RESULT_WIDTH + timeWidth + 4 * GAP;
	let commandWidth = width - fixed - directoryWidth;
	if (commandWidth < MIN_COMMAND_WIDTH) {
		directoryWidth = Math.max(0, directoryWidth - (MIN_COMMAND_WIDTH - commandWidth));
		commandWidth = width - fixed - directoryWidth;
	}
	commandWidth = Math.max(1, commandWidth);

	const tool = fit(theme.fg('toolTitle', theme.bold(cells.tool)), TOOL_WIDTH);
	const command = fit(theme.fg('accent', truncateCommand(cells.command, commandWidth)), commandWidth);
	const directory = cells.directory.length === 0
		? ' '.repeat(directoryWidth)
		: fit(theme.fg('muted', truncateToWidth(cells.directory, directoryWidth, '…')), directoryWidth);
	const state = resultText(cells.result);
	const result = fit(theme.fg(resultRole(cells.result), state), RESULT_WIDTH);
	const time = fit(theme.fg('dim', cells.time), timeWidth);

	const line = [tool, command, directory, result, time].join(' '.repeat(GAP));
	return visibleWidth(line) > width ? truncateToWidth(line, width, '…') : line;
}

/** The dim header line, laid out exactly like a row so the columns align. */
export function renderHeaderLine(theme: TableTheme, width: number): string {
	if (width <= 0) return '';
	const dim = (text: string) => theme.fg('dim', text);
	const timeWidth = 4;
	let directoryWidth = visibleWidth('Directory');
	const fixed = TOOL_WIDTH + RESULT_WIDTH + timeWidth + 4 * GAP;
	let commandWidth = width - fixed - directoryWidth;
	if (commandWidth < MIN_COMMAND_WIDTH) {
		directoryWidth = Math.max(0, directoryWidth - (MIN_COMMAND_WIDTH - commandWidth));
		commandWidth = width - fixed - directoryWidth;
	}
	commandWidth = Math.max(1, commandWidth);
	const line = [
		fit(dim('Tool'), TOOL_WIDTH),
		fit(dim(truncateCommand('Command or file', commandWidth)), commandWidth),
		fit(dim(truncateToWidth('Directory', directoryWidth, '…')), directoryWidth),
		fit(dim('Result'), RESULT_WIDTH),
		fit(dim('Time'), timeWidth),
	].join(' '.repeat(GAP));
	return visibleWidth(line) > width ? truncateToWidth(line, width, '…') : line;
}

/** Build the row cells for one tool call from its args and render context. */
export function rowInputFor(
	toolName: TableToolName,
	args: Record<string, unknown>,
	context: ToolRowContext,
): RowCells {
	const state = resultState(context.isPartial === true, context.isError === true);
	return {
		tool: toolName,
		command: commandCell(toolName, args),
		directory: directoryCell(toolName, args, context.cwd ?? ''),
		result: state,
		time: state === 'running' ? '' : formatDuration(context.durationMs),
	};
}

/**
 * Header ownership for one agent run: the first table row of the run draws the
 * header and keeps drawing it on every re-render; reset() (on before_agent_start)
 * hands it to the first row of the next run.
 */
export class ToolTableRun {
	private headerOwner: string | undefined;

	reset(): void {
		this.headerOwner = undefined;
	}

	/** True when this tool call's row should draw the header line above it. */
	claimHeader(toolCallId: string): boolean {
		if (this.headerOwner === undefined) {
			this.headerOwner = toolCallId;
			return true;
		}
		return this.headerOwner === toolCallId;
	}
}

/** The row component: header (when this call owns it) plus the single row line. */
export class ToolTableRowComponent implements Component {
	private readonly toolName: TableToolName;
	private readonly args: Record<string, unknown>;
	private readonly theme: TableTheme;
	private readonly context: ToolRowContext;
	private readonly run: ToolTableRun;

	constructor(
		toolName: TableToolName,
		args: Record<string, unknown>,
		theme: TableTheme,
		context: ToolRowContext,
		run: ToolTableRun,
	) {
		this.toolName = toolName;
		this.args = args;
		this.theme = theme;
		this.context = context;
		this.run = run;
	}

	render(width: number): string[] {
		if (width <= 0) return [];
		// renderShell "self": pi does not pad for us, the row applies outputPad itself.
		const padLength = Math.min(Math.max(0, this.context.outputPad ?? 0), width);
		const pad = ' '.repeat(padLength);
		const inner = width - padLength;
		if (inner <= 0) return [pad];
		const lines: string[] = [];
		if (this.run.claimHeader(this.context.toolCallId ?? '')) {
			lines.push(pad + renderHeaderLine(this.theme, inner));
		}
		lines.push(pad + renderRowLine(rowInputFor(this.toolName, this.args, this.context), this.theme, inner));
		return lines;
	}

	invalidate(): void {}
}

/**
 * The pi.registerToolRenderer resolver: the seven built-ins get the table row
 * (self shell, collapsed result slot empty), expanded delegates to next(), and
 * every other tool name returns next() untouched, so codemode and the gentle /
 * MCP / subagent tools keep their own cards.
 */
export function createToolTableResolver(run: ToolTableRun = new ToolTableRun()): ToolRendererResolver {
	return (toolName, next) => {
		if (!isTableTool(toolName)) return next();
		const fallback = next();
		return {
			renderShell: 'self',
			renderCall(args, theme, context) {
				if (context.expanded && fallback?.renderCall) {
					return fallback.renderCall(args, theme, context);
				}
				return new ToolTableRowComponent(
					toolName,
					record(args),
					theme,
					context as unknown as ToolRowContext,
					run,
				);
			},
			renderResult(result: AgentToolResult<unknown>, options: ToolRenderResultOptions, theme, context) {
				if (options.expanded && fallback?.renderResult) {
					return fallback.renderResult(result, options, theme, context);
				}
				// Collapsed: the row already carries the result and the time; render nothing.
				return new Container();
			},
		};
	};
}
