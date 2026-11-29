/**
 * The tool table: one compact row per built-in tool call (bash, read, edit,
 * write, grep, find, ls), header once per agent run. codemode and every other
 * tool keep whatever `next()` would render.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import type { ToolRenderers } from '@earendil-works/pi-coding-agent';
import {
	TABLE_TOOLS,
	ToolTableRun,
	commandCell,
	createToolTableResolver,
	directoryCell,
	formatDuration,
	isTableTool,
	resultState,
	renderHeaderLine,
	renderRowLine,
	rowInputFor,
	truncateCommand,
	type TableTheme,
} from '../extensions/lib/tool-table.ts';
import { plainTheme, strictTheme } from './support/themes.ts';

// `never` so the same stub satisfies both the pure TableTheme functions and the
// renderer slots, whose theme parameter is pi's full Theme class.
const theme = (): never => plainTheme() as never;

/** A minimal structural render context; the real ToolRenderContext satisfies it. */
function ctx(over: Record<string, unknown> = {}): never {
	return {
		toolCallId: 'call-1',
		cwd: '/repo',
		isPartial: true,
		isError: false,
		expanded: false,
		durationMs: undefined,
		outputPad: 1,
		args: {},
		...over,
	} as never;
}

test('the seven built-in tools are table tools, nothing else is', () => {
	assert.deepEqual([...TABLE_TOOLS].sort(), ['bash', 'edit', 'find', 'grep', 'ls', 'read', 'write']);
	for (const name of TABLE_TOOLS) assert.ok(isTableTool(name), name);
	for (const name of ['codemode', 'subagent_parent_message', 'mem_save', 'todo', 'gentle_review', 'mcp__srv__tool', 'powershell', 'user_bash']) {
		assert.ok(!isTableTool(name), name);
	}
});

test('commandCell: bash collapses newlines to "; "', () => {
	assert.equal(commandCell('bash', { command: 'rg foo\nls\n  npm test  ' }), 'rg foo; ls; npm test');
	assert.equal(commandCell('bash', { command: 'ls -la' }), 'ls -la');
	assert.equal(commandCell('bash', {}), '');
});

test('commandCell: file tools show the basename, read may append the line range', () => {
	assert.equal(commandCell('read', { path: '/repo/session/sessionmanager.go' }), 'sessionmanager.go');
	assert.equal(commandCell('read', { path: 'session/server.go', offset: 10, limit: 5 }), 'server.go:10-14');
	assert.equal(commandCell('read', { path: 'server.go', offset: 3 }), 'server.go:3');
	assert.equal(commandCell('read', { path: 'server.go', limit: 7 }), 'server.go:1-7');
	assert.equal(commandCell('edit', { path: 'src/lib/a.ts' }), 'a.ts');
	assert.equal(commandCell('write', { path: 'README.md' }), 'README.md');
});

test('commandCell: grep and find show the pattern, ls the path', () => {
	assert.equal(commandCell('grep', { pattern: 'TODO' }), 'TODO');
	assert.equal(commandCell('find', { pattern: '*.ts' }), '*.ts');
	assert.equal(commandCell('ls', { path: 'src' }), 'src');
	assert.equal(commandCell('ls', {}), '.');
});

test('directoryCell: file tools get the dirname relative to cwd with trailing "/"', () => {
	assert.equal(directoryCell('read', { path: 'session/sessionmanager.go' }, '/repo'), 'session/');
	assert.equal(directoryCell('read', { path: '/repo/server.go' }, '/repo'), '');
	assert.equal(directoryCell('read', { path: 'server.go' }, '/repo'), '');
	assert.equal(directoryCell('edit', { path: 'src/lib/a.ts' }, '/repo'), 'src/lib/');
	assert.equal(directoryCell('read', { path: '/other/x.go' }, '/repo'), '../other/');
});

test('directoryCell: grep/find/ls get their path arg relative to cwd, bash gets nothing', () => {
	assert.equal(directoryCell('grep', { pattern: 'x', path: 'src' }, '/repo'), 'src');
	assert.equal(directoryCell('grep', { pattern: 'x', path: '.' }, '/repo'), '');
	assert.equal(directoryCell('grep', { pattern: 'x' }, '/repo'), '');
	assert.equal(directoryCell('find', { pattern: '*', path: 'src/lib' }, '/repo'), 'src/lib');
	assert.equal(directoryCell('ls', { path: 'docs' }, '/repo'), 'docs');
	assert.equal(directoryCell('bash', { command: 'ls' }, '/repo'), '');
});

test('resultState: error wins, then running, then done', () => {
	assert.equal(resultState(true, false), 'running');
	assert.equal(resultState(false, false), 'done');
	assert.equal(resultState(false, true), 'error');
	assert.equal(resultState(true, true), 'error');
});

test('formatDuration: 0s, seconds, and m:ss past a minute; empty while running', () => {
	assert.equal(formatDuration(undefined), '');
	assert.equal(formatDuration(0), '0s');
	assert.equal(formatDuration(999), '1s');
	assert.equal(formatDuration(12_000), '12s');
	assert.equal(formatDuration(59_000), '59s');
	assert.equal(formatDuration(60_000), '1m00s');
	assert.equal(formatDuration(61_000), '1m01s');
	assert.equal(formatDuration(63_000), '1m03s');
});

test('truncateCommand: never wider than maxWidth, ellipsis " …" when cut', () => {
	assert.equal(truncateCommand('short', 10), 'short');
	const cut = truncateCommand('ripgrep --hidden; ls; rg foo', 12);
	assert.ok(visibleWidth(cut) <= 12, `cut too wide: ${JSON.stringify(cut)}`);
	const stripped = stripTerminalSequences(cut);
	assert.ok(stripped.endsWith(' …'), `no " …" tail: ${JSON.stringify(stripped)}`);
});

test('renderHeaderLine: the five column labels, dim, within the width', () => {
	const line = renderHeaderLine(theme(), 80);
	assert.equal(visibleWidth(line), 80);
	for (const label of ['Tool', 'Command or file', 'Directory', 'Result', 'Time']) {
		assert.ok(line.includes(label), `missing ${label}: ${line}`);
	}
	assert.ok(line.indexOf('Tool') < line.indexOf('Command or file'));
	assert.ok(line.indexOf('Directory') < line.indexOf('Result'));
	assert.ok(line.indexOf('Result') < line.indexOf('Time'));
});

test('renderRowLine: one line with the five cells, never wider than the width', () => {
	const line = renderRowLine(
		{ tool: 'read', command: 'server.go', directory: 'server/', result: 'done', time: '0s' },
		theme(),
		80,
	);
	assert.equal(visibleWidth(line), 80);
	for (const cell of ['read', 'server.go', 'server/', 'done', '0s']) {
		assert.ok(line.includes(cell), `missing ${cell}: ${line}`);
	}
});

test('renderRowLine: a long command is truncated with " …" and the line still fits', () => {
	for (const width of [20, 33, 40, 55, 80, 120]) {
		const line = renderRowLine(
			{
				tool: 'bash',
				command: 'ripgrep --hidden; ls; ripgrep foo; ripgrep bar | head',
				directory: '',
				result: 'running',
				time: '',
			},
			theme(),
			width,
		);
		assert.ok(visibleWidth(line) <= width, `width ${width}: ${visibleWidth(line)} > ${width}: ${JSON.stringify(line)}`);
	}
	const narrow = renderRowLine(
		{ tool: 'bash', command: 'ripgrep --hidden; ls; ripgrep foo', directory: '', result: 'done', time: '12s' },
		theme(),
		40,
	);
	assert.ok(narrow.includes('…'), `expected truncation: ${narrow}`);
	assert.ok(narrow.includes('done'));
	assert.ok(narrow.includes('12s'));
});

test('the row only asks theme roles every gentle-pi theme carries', () => {
	const strict = strictTheme();
	renderRowLine({ tool: 'bash', command: 'ls', directory: '', result: 'running', time: '' }, strict, 80);
	renderRowLine({ tool: 'read', command: 'a.go', directory: 'src/', result: 'done', time: '0s' }, strict, 80);
	renderRowLine({ tool: 'grep', command: 'TODO', directory: 'src', result: 'error', time: '1m03s' }, strict, 80);
	renderHeaderLine(strict, 80);
	const allowed = new Set(['toolTitle', 'accent', 'muted', 'dim', 'success', 'warning', 'error']);
	for (const role of strict.requested) assert.ok(allowed.has(role), `unexpected role ${role}`);
});

test('the result cell is coloured by state: warning/success/error', () => {
	// A theme that paints real ANSI (invisible to visibleWidth, so the columns
	// lay out at width 80 exactly like a real theme) and records the role per text.
	const seen: [string, string][] = [];
	const ansi: TableTheme = {
		fg: (role, text) => {
			seen.push([role, text]);
			return `\x1b[38;5;1m${text}\x1b[39m`;
		},
		bold: (text) => text,
	};
	const running = renderRowLine({ tool: 'bash', command: 'ls', directory: '', result: 'running', time: '' }, ansi, 80);
	assert.ok(visibleWidth(running) <= 80);
	assert.ok(seen.some(([role, text]) => role === 'warning' && text === 'running'), JSON.stringify(seen));
	seen.length = 0;
	const done = renderRowLine({ tool: 'bash', command: 'ls', directory: '', result: 'done', time: '0s' }, ansi, 80);
	assert.ok(seen.some(([role, text]) => role === 'success' && text === 'done'), JSON.stringify(seen));
	seen.length = 0;
	const failed = renderRowLine({ tool: 'bash', command: 'ls', directory: '', result: 'error', time: '0s' }, ansi, 80);
	assert.ok(seen.some(([role, text]) => role === 'error' && text === 'error'), JSON.stringify(seen));
});

test('rowInputFor: running rows carry no time, finished rows carry the formatted duration', () => {
	const running = rowInputFor('bash', { command: 'ls' }, ctx({ isPartial: true, durationMs: undefined }));
	assert.deepEqual(running, { tool: 'bash', command: 'ls', directory: '', result: 'running', time: '' });
	const done = rowInputFor('read', { path: 'server.go' }, ctx({ isPartial: false, isError: false, durationMs: 61_000 }));
	assert.deepEqual(done, { tool: 'read', command: 'server.go', directory: '', result: 'done', time: '1m01s' });
	const failed = rowInputFor('grep', { pattern: 'x', path: 'src' }, ctx({ isPartial: false, isError: true, durationMs: 0 }));
	assert.deepEqual(failed, { tool: 'grep', command: 'x', directory: 'src', result: 'error', time: '0s' });
});

test('ToolTableRun: the header belongs to the first row of a run and stays stable across re-renders', () => {
	const run = new ToolTableRun();
	assert.equal(run.claimHeader('a'), true, 'first row of the run draws the header');
	assert.equal(run.claimHeader('b'), false, 'later rows do not');
	assert.equal(run.claimHeader('a'), true, 'the owning row keeps the header on re-render');
	run.reset();
	assert.equal(run.claimHeader('c'), true, 'after a reset the next row owns the header again');
});

interface Marker {
	render(width: number): string[];
	invalidate(): void;
}

function fallbackRenderers() {
	const marker: Marker = { render: () => ['FALLBACK'], invalidate: () => {} };
	const calls: string[] = [];
	return {
		marker,
		calls,
		renderers: {
			renderShell: 'default',
			renderCall: (..._args: unknown[]) => {
				calls.push('call');
				return marker;
			},
			renderResult: (..._args: unknown[]) => {
				calls.push('result');
				return marker;
			},
		} as ToolRenderers,
	};
}

test('the resolver leaves codemode, MCP and every other tool to next(), unchanged', () => {
	const resolve = createToolTableResolver(new ToolTableRun());
	const { renderers } = fallbackRenderers();
	for (const name of ['codemode', 'subagent_parent_message', 'mem_save', 'gentle_review', 'mcp__srv__tool', 'todo']) {
		assert.equal(resolve(name, () => renderers), renderers, name);
	}
	assert.equal(resolve('codemode', () => undefined), undefined);
});

test('the resolver claims the seven built-ins with a self-shell row renderer', () => {
	const resolve = createToolTableResolver(new ToolTableRun());
	const { renderers } = fallbackRenderers();
	for (const name of TABLE_TOOLS) {
		const resolved = resolve(name, () => renderers);
		assert.ok(resolved, name);
		assert.equal(resolved.renderShell, 'self', name);
		assert.equal(typeof resolved.renderCall, 'function', name);
		assert.equal(typeof resolved.renderResult, 'function', name);
	}
});

test('collapsed renderCall draws header once per run plus one row, within the width', () => {
	const run = new ToolTableRun();
	const resolve = createToolTableResolver(run);
	const { renderers } = fallbackRenderers();
	const resolved = resolve('read', () => renderers)!;
	const renderCall = resolved.renderCall!;

	const first = renderCall({ path: 'session/server.go' }, theme(), ctx({ toolCallId: 'a', isPartial: false, durationMs: 0 }));
	const firstLines = first.render(80);
	assert.equal(firstLines.length, 2, 'header + row');
	assert.ok(firstLines[0].includes('Tool'), `header line: ${firstLines[0]}`);
	assert.ok(firstLines[1].includes('server.go'));
	assert.ok(firstLines[1].includes('session/'));
	assert.ok(firstLines[1].includes('done'));
	assert.ok(firstLines[1].includes('0s'));

	const second = renderCall({ path: 'other.go' }, theme(), ctx({ toolCallId: 'b', isPartial: false, durationMs: 12_000 }));
	assert.equal(second.render(80).length, 1, 'no second header in the same run');

	const firstAgain = renderCall({ path: 'session/server.go' }, theme(), ctx({ toolCallId: 'a', isPartial: false, durationMs: 0 }));
	assert.equal(firstAgain.render(80).length, 2, 'the owning row keeps its header across re-renders');

	for (const width of [30, 60, 100]) {
		const row = renderCall(
			{ path: 'src/lib/sessionmanager.go' },
			theme(),
			ctx({ toolCallId: 'w', isPartial: true, outputPad: 2 }),
		);
		for (const line of row.render(width)) {
			assert.ok(visibleWidth(line) <= width, `width ${width}: ${visibleWidth(line)} > ${width}: ${JSON.stringify(line)}`);
		}
	}

	run.reset();
	const afterReset = renderCall({ path: 'z.go' }, theme(), ctx({ toolCallId: 'c', isPartial: false, durationMs: 0 }));
	assert.equal(afterReset.render(80).length, 2, 'header comes back on the first row of the next run');
});

test('the row shows running while partial, done with time on success, error on failure', () => {
	const resolve = createToolTableResolver(new ToolTableRun());
	const resolved = resolve('bash', () => fallbackRenderers().renderers)!;
	const renderCall = resolved.renderCall!;
	const rowLine = (over: Record<string, unknown>, command = 'ls -la'): string => {
		const component = renderCall({ command }, theme(), ctx({ ...over, toolCallId: `id-${JSON.stringify(over)}` }));
		return component.render(80).find((line) => line.includes('bash')) ?? '';
	};
	const running = rowLine({ isPartial: true, durationMs: undefined });
	assert.ok(running.includes('running'), running);
	assert.ok(!running.includes('s  '), 'no time while running');
	const done = rowLine({ isPartial: false, isError: false, durationMs: 61_000 });
	assert.ok(done.includes('done'), done);
	assert.ok(done.includes('1m01s'), done);
	const failed = rowLine({ isPartial: false, isError: true, durationMs: 0 });
	assert.ok(failed.includes('error'), failed);
});

test('the collapsed renderResult renders nothing, so rows stack tightly', () => {
	const resolve = createToolTableResolver(new ToolTableRun());
	const resolved = resolve('bash', () => fallbackRenderers().renderers)!;
	const component = resolved.renderResult!(
		{ content: [{ type: 'text', text: 'hello' }], details: {} } as never,
		{ expanded: false, isPartial: false },
		theme(),
		ctx({ toolCallId: 'x' }),
	);
	assert.deepEqual(component.render(80), []);
});

test('expanded falls back to what next() would render, in both slots', () => {
	const resolve = createToolTableResolver(new ToolTableRun());
	const { renderers, marker, calls } = fallbackRenderers();
	const resolved = resolve('edit', () => renderers)!;

	const call = resolved.renderCall!({ path: 'a.ts' }, theme(), ctx({ toolCallId: 'e1', expanded: true }));
	assert.equal(call, marker, 'expanded renderCall must be next()\'s component');

	const result = resolved.renderResult!(
		{ content: [], details: {} } as never,
		{ expanded: true, isPartial: false },
		theme(),
		ctx({ toolCallId: 'e1', expanded: true }),
	);
	assert.equal(result, marker, 'expanded renderResult must be next()\'s component');
	assert.deepEqual(calls.sort(), ['call', 'result']);
});
