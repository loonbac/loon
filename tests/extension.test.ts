import test from 'node:test';
import assert from 'node:assert/strict';
import {
	createLoonExtension,
	HeaderWatchdog,
	WATCHDOG_CONFIG,
	WIDGET_KEY,
	type LoonDeps,
	type LoonState,
} from '../extensions/loon-startup.ts';
import { DEFAULT_GENTLE_SETTINGS } from '../extensions/lib/gentle-config.ts';
import { DEFAULT_LOON_SETTINGS, type LoonSettings } from '../extensions/lib/loon-config.ts';
import { ansiTheme, plainTheme, strictTheme } from './support/themes.ts';
import { WALLPAPER_THEME_NAME } from '../extensions/lib/wallpaper-theme.ts';

type Handler = (event: unknown, ctx: FakeContext) => unknown;

interface FakeUi {
	theme: unknown;
	setHeader: (factory: unknown) => void;
	setWidget: (key: string, content: unknown, options?: unknown) => void;
	setFooter: (value: unknown) => void;
	setWorkingIndicator: (value: unknown) => void;
	notify: (message: string, kind: string) => void;
	select: (title: string, options: string[]) => Promise<string | undefined>;
	notifyQueue: string[];
	selectQueue: string[];
	calls: [string, unknown, unknown?][];
}

interface FakeContext {
	mode: string;
	hasUI: boolean;
	cwd: string;
	model: { provider: string; id: string };
	ui: FakeUi;
}

function fakeContext(): FakeContext {
	const calls: [string, unknown, unknown?][] = [];
	const ui: FakeUi = {
		theme: strictTheme(),
		setHeader: (factory) => {
			calls.push(['setHeader', factory]);
		},
		setWidget: (key, content, options) => {
			calls.push(['setWidget', key, { content, options }]);
		},
		setFooter: (value) => {
			calls.push(['setFooter', value]);
		},
		setWorkingIndicator: (value) => {
			calls.push(['setWorkingIndicator', value]);
		},
		notify: (message) => {
			ui.notifyQueue.push(message);
		},
		select: async (_title, options) => {
			const queued = ui.selectQueue.shift();
			if (queued === undefined) return undefined;
			return options.find((option) => option.startsWith(queued)) ?? queued;
		},
		notifyQueue: [],
		selectQueue: [],
		calls,
	};
	return { mode: 'tui', hasUI: true, cwd: '/home/loon/Workspace/mypi', model: { provider: 'openai-codex', id: 'gpt-5.5' }, ui };
}

interface FakePi {
	commands: Map<string, { description: string; handler: unknown }>;
	handlers: Map<string, Handler[]>;
	toolRenderers: ((toolName: string, next: () => unknown) => unknown)[];
	on(event: string, handler: Handler): void;
	registerCommand(name: string, options: { description: string; handler: unknown }): void;
	registerToolRenderer(resolver: (toolName: string, next: () => unknown) => unknown): void;
	getCommands(): { name: string }[];
	getThinkingLevel(): string;
}

function fakePi(): FakePi {
	const commands = new Map<string, { description: string; handler: unknown }>();
	const handlers = new Map<string, Handler[]>();
	const toolRenderers: FakePi['toolRenderers'] = [];
	return {
		commands,
		handlers,
		toolRenderers,
		on: (event, handler) => {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
		registerCommand: (name, options) => {
			commands.set(name, options);
		},
		registerToolRenderer: (resolver) => {
			toolRenderers.push(resolver);
		},
		getCommands: () => [{ name: 'deploy' }, { name: 'review' }, { name: 'ship' }, { name: 'explain' }],
		getThinkingLevel: () => 'high',
	};
}

interface FakeConfig {
	deps: LoonDeps;
	writes: LoonSettings[];
	state: LoonState;
	wallpaperRgb: [number, number, number] | undefined;
	themeCalls: unknown[];
	themeResult: 'written' | 'up-to-date' | 'skipped-foreign' | 'skipped-no-accent';
	/** What the package reports as missing: undefined means "do not ask". */
	missing: string[] | undefined;
	set(next: Partial<LoonState>): void;
	emit(): void;
	disposed(): number;
}

/** Every settings source replaced: no test ever touches a real config home. */
function fakeConfig(initial: Partial<LoonState> = {}): FakeConfig {
	let state: LoonState = {
		loon: { ...DEFAULT_LOON_SETTINGS, ...(initial.loon ?? {}) },
		gentle: { ...DEFAULT_GENTLE_SETTINGS, ...(initial.gentle ?? {}) },
	};
	const writes: LoonSettings[] = [];
	let emitHandler: (() => void) | undefined;
	let disposeCount = 0;
	const config: FakeConfig = {
		writes,
		state,
		wallpaperRgb: undefined,
		themeCalls: [],
		themeResult: 'written',
		missing: undefined,
		deps: {
			patchMissing: () => config.missing ?? [],
			read: () => ({ loon: { ...state.loon }, gentle: { ...state.gentle } }),
			write: (settings) => {
				writes.push(settings);
				state = { ...state, loon: settings };
				config.state = state;
			},
			wallpaper: () => config.wallpaperRgb,
			ensureTheme: (accent) => {
				config.themeCalls.push(accent);
				return { result: config.themeResult, path: '/tmp/themes/Wallpaper (LOON).json' };
			},
			watch: (onChange) => {
				emitHandler = onChange;
				return () => {
					disposeCount += 1;
					emitHandler = undefined;
				};
			},
		},
		set: (next) => {
			state = { ...state, ...next };
			config.state = state;
		},
		emit: () => emitHandler?.(),
		disposed: () => disposeCount,
	};
	return config;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function boot(initial: Partial<LoonState> = {}, clock?: FakeClock) {
	const pi = fakePi();
	const ctx = fakeContext();
	const config = fakeConfig(initial);
	createLoonExtension(pi as never, { ...config.deps, ...(clock ? { clock } : {}) });
	return { pi, ctx, config };
}

function startSession(pi: FakePi, ctx: FakeContext): void {
	for (const handler of pi.handlers.get('session_start') ?? []) handler({}, ctx);
}

function headerFactories(ctx: FakeContext): unknown[] {
	return ctx.ui.calls.filter(([name]) => name === 'setHeader').map(([, value]) => value);
}

function widgets(ctx: FakeContext): [string, { content: unknown; options: unknown }][] {
	return ctx.ui.calls
		.filter(([name]) => name === 'setWidget')
		.map(([, key, value]) => [key as string, value as { content: unknown; options: unknown }]);
}

type Factory = (tui: unknown, theme: unknown) => { render(width: number): string[] };

function renderHeader(ctx: FakeContext, width = 80): string[] {
	const name = (ctx.ui.theme as { name?: string } | undefined)?.name;
	return renderHeaderWith(ctx, name, width);
}

/** Render with a specific active theme name, as pi would after a theme change. */
function renderHeaderWith(ctx: FakeContext, themeName: string | undefined, width = 80): string[] {
	const factory = headerFactories(ctx).at(-1) as Factory;
	ctx.ui.theme = { ...plainTheme(), name: themeName };
	return factory({ requestRender: () => {} }, ctx.ui.theme).render(width);
}

/** Render with an explicit active theme, as pi would hand one after a theme change. */
function renderForTheme(ctx: FakeContext, theme: unknown, width = 80): string[] {
	const factory = headerFactories(ctx).at(-1) as Factory;
	ctx.ui.theme = theme;
	return factory({ requestRender: () => {} }, theme).render(width);
}

function renderWidget(ctx: FakeContext, width = 80): string[] {
	const content = widgets(ctx).at(-1)?.[1].content as Factory;
	return content({ requestRender: () => {} }, plainTheme()).render(width);
}

test('registers no command of its own', () => {
	// Every setting lives in gentle-pi's menu; LOON adds no command to /commands.
	const { pi } = boot();
	assert.deepEqual([...pi.commands.keys()], []);
});

test('registers one tool renderer: rows for the built-ins, next() for codemode and the rest', () => {
	const { pi, ctx } = boot();
	assert.equal(pi.toolRenderers.length, 1);
	const resolve = pi.toolRenderers[0] as (toolName: string, next: () => unknown) => any;

	const fallback = { renderShell: 'default', renderCall: () => null, renderResult: () => null };
	assert.equal(resolve('codemode', () => fallback), fallback, 'codemode must keep next() untouched');
	assert.equal(resolve('mcp__srv__tool', () => fallback), fallback, 'MCP tools must keep next() untouched');

	const row = resolve('read', () => fallback);
	assert.equal(row.renderShell, 'self');
	assert.equal(typeof row.renderCall, 'function');
	assert.equal(typeof row.renderResult, 'function');

	// The first built-in row of a run draws the header; before_agent_start hands
	// it to the first row of the next run.
	const theme = plainTheme();
	const context = (toolCallId: string) => ({
		toolCallId, cwd: '/w', isPartial: false, isError: false, expanded: false, durationMs: 0, outputPad: 0,
	}) as never;
	assert.equal(row.renderCall({ path: 'a.go' }, theme, context('a')).render(80).length, 2, 'header + row');
	assert.equal(row.renderCall({ path: 'b.go' }, theme, context('b')).render(80).length, 1, 'no second header');
	for (const handler of pi.handlers.get('before_agent_start') ?? []) handler({}, ctx);
	assert.equal(row.renderCall({ path: 'c.go' }, theme, context('c')).render(80).length, 2, 'header again on the next run');
});

test('installs the header on session start, after the first macrotask', async () => {
	const { pi, ctx } = boot();
	startSession(pi, ctx);
	assert.deepEqual(headerFactories(ctx), [], 'installed synchronously instead of after the event');

	await wait(50);
	assert.ok(headerFactories(ctx).length >= 1);
	assert.equal(typeof headerFactories(ctx).at(-1), 'function');
});

test('applying the header touches no footer, spinner, title or editor', async () => {
	const { pi, ctx } = boot();
	startSession(pi, ctx);
	await wait(500);
	assert.deepEqual([...new Set(ctx.ui.calls.map(([name]) => name))], ['setHeader']);
});

test('the installed header renders the capture and keeps the restore tip', async () => {
	const { pi, ctx } = boot();
	startSession(pi, ctx);
	await wait(50);

	const rendered = renderHeader(ctx).join('\n');
	assert.match(rendered, /Pi v/);
	assert.match(rendered, /Getting started/);
	for (const gone of ['/use-loon-tui', '/use-default-tui', '/loon:tui']) {
		assert.ok(!rendered.includes(gone), 'the header advertises a command that does not exist: ' + gone);
	}
});

test('the tips are fixed once per session, not reshuffled per install', async () => {
	const { pi, ctx } = boot();
	startSession(pi, ctx);
	await wait(500);
	const renders = headerFactories(ctx).map(() => renderHeader(ctx).join('\n'));
	for (const rendered of renders) assert.equal(rendered, renders[0]);
});

test('nothing is installed when the context has no TUI', async () => {
	const { pi, ctx } = boot();
	const headless = { ...ctx, mode: 'print' };
	startSession(pi, headless);
	await wait(50);
	assert.deepEqual(headerFactories(headless), []);
});

/* S9: sin parche no se pinta. */

test('a refused patch installs no header and regenerates no theme', async () => {
	// gentle-pi 4.7.0 con el parche aún en 4.6.0: la reparación se niega y LOON no
	// pinta roto — ni header ni tema — hasta que los marcadores vuelven.
	const { pi, ctx, config } = boot();
	config.missing = ['lib/shell-bar.ts'];
	startSession(pi, ctx);
	await wait(50);
	assert.deepEqual(headerFactories(ctx), [], 'el header se instaló sin parche');
	assert.deepEqual(config.themeCalls, [], 'el tema se regeneró sin parche');
});

test('LOON vuelve sin reiniciar en cuanto los marcadores vuelven', async () => {
	const { pi, ctx, config } = boot();
	config.missing = ['lib/shell-bar.ts'];
	startSession(pi, ctx);
	await wait(50);
	assert.deepEqual(headerFactories(ctx), [], 'el header se instaló sin parche');
	// El parche aplicado a mano: el siguiente refresh lo detecta y LOON vuelve. El
	// refresh corre con un cambio de ajustes o un arranque; aquí se toca el mark.
	config.missing = [];
	config.set({ loon: { ...config.state.loon, mark: !config.state.loon.mark } });
	config.emit();
	await wait(50);
	assert.equal(typeof headerFactories(ctx).at(-1), 'function', 'LOON no volvió tras el parche');
	assert.ok(config.themeCalls.length >= 1, 'el tema no se regeneró tras el parche');
});

/* S3: headerPlacement, in both directions and without a restart. */

test('gentle-pi’s below-input placement moves its bar, never the banner', async () => {
	// The user saw the banner slide under the editor together with gentle-pi’s bar.
	// The banner lives in pi’s header slot and does not follow that setting.
	const { pi, ctx } = boot({ gentle: { ...DEFAULT_GENTLE_SETTINGS, headerPlacement: 'below-input' } });
	startSession(pi, ctx);
	await wait(50);

	assert.equal(typeof headerFactories(ctx).at(-1), 'function', 'the banner left the header slot');
	assert.deepEqual(widgets(ctx), [], 'the banner was drawn as a widget under the editor');
	assert.match(renderHeader(ctx).join('\n'), /Getting started/);
});

test('a live placement change leaves the banner where it is', async () => {
	const { pi, ctx, config } = boot({ gentle: { ...DEFAULT_GENTLE_SETTINGS, headerPlacement: 'below-input' } });
	startSession(pi, ctx);
	await wait(50);

	config.set({ gentle: { ...config.state.gentle, headerPlacement: 'top' } });
	config.emit();
	assert.equal(typeof headerFactories(ctx).at(-1), 'function', 'the banner is not in the header slot');

	config.set({ gentle: { ...config.state.gentle, headerPlacement: 'below-input' } });
	config.emit();
	assert.equal(typeof headerFactories(ctx).at(-1), 'function', 'the banner left the header slot when the bar moved down');
	assert.deepEqual(widgets(ctx), [], 'a banner widget appeared under the editor');
});

/* S4/S5: `source` decides who paints, and LOON never reclaims what it does not own. */

test('source rose leaves the header to gentle-pi', async () => {
	const { pi, ctx } = boot({ loon: { ...DEFAULT_LOON_SETTINGS, source: 'rose' } });
	startSession(pi, ctx);
	await wait(500);

	assert.equal(headerFactories(ctx).at(-1), undefined, 'LOON took the slot gentle-pi was asked to paint');
	assert.deepEqual(widgets(ctx), []);
});

test('source off leaves pi its own header', async () => {
	const { pi, ctx } = boot({ loon: { ...DEFAULT_LOON_SETTINGS, source: 'off' } });
	startSession(pi, ctx);
	await wait(500);

	assert.equal(headerFactories(ctx).at(-1), undefined);
	assert.deepEqual(widgets(ctx), []);
});

test('a live change of source hands the slot over and takes it back', async () => {
	const { pi, ctx, config } = boot();
	startSession(pi, ctx);
	await wait(50);
	assert.equal(typeof headerFactories(ctx).at(-1), 'function');

	config.set({ loon: { ...DEFAULT_LOON_SETTINGS, source: 'rose' } });
	config.emit();
	assert.equal(headerFactories(ctx).at(-1), undefined, 'LOON kept the slot after source became rose');

	config.set({ loon: { ...DEFAULT_LOON_SETTINGS, source: 'loon' } });
	config.emit();
	assert.equal(typeof headerFactories(ctx).at(-1), 'function', 'LOON did not come back');
});

test('a settings change takes the header away and gives it back', async () => {
	// The slot is released and reclaimed from the file alone: no command does it now.
	const { pi, ctx, config } = boot({ loon: { ...DEFAULT_LOON_SETTINGS, enabled: true } });
	startSession(pi, ctx);
	await wait(50);
	assert.equal(typeof headerFactories(ctx).at(-1), 'function');

	config.set({ loon: { ...DEFAULT_LOON_SETTINGS, enabled: false } });
	config.emit();
	assert.equal(ctx.ui.calls.at(-1)?.[0], 'setHeader');
	assert.equal(ctx.ui.calls.at(-1)?.[1], undefined, 'the header was not released');

	config.set({ loon: { ...DEFAULT_LOON_SETTINGS, enabled: true } });
	config.emit();
	assert.equal(typeof headerFactories(ctx).at(-1), 'function', 'the header did not come back');
});

test('a disabled banner installs nothing at all', async () => {
	const { pi, ctx } = boot({ loon: { ...DEFAULT_LOON_SETTINGS, enabled: false, accent: 'banner' } });
	startSession(pi, ctx);
	await wait(500);

	assert.deepEqual(headerFactories(ctx), []);
	assert.deepEqual(widgets(ctx), []);
});

test('the accent source decides between the theme and gentle-pi’s colour', async () => {
	const { pi, ctx, config } = boot({
		loon: { ...DEFAULT_LOON_SETTINGS, enabled: true, accent: 'banner' },
		gentle: { ...DEFAULT_GENTLE_SETTINGS, accentColor: 'cyan' },
	});
	startSession(pi, ctx);
	await wait(50);
	assert.ok(renderHeader(ctx).join('\n').includes('\x1b[38;2;95;210;255m'), 'the gentle colour was not painted');

	config.set({ loon: { ...DEFAULT_LOON_SETTINGS, enabled: true, accent: 'theme' } });
	config.emit();
	assert.ok(!renderHeader(ctx).join('\n').includes('\x1b[38;2;'), 'the theme accent was not restored');
});

test('density reaches the drawn header', async () => {
	const { pi, ctx } = boot({ gentle: { ...DEFAULT_GENTLE_SETTINGS, density: 'minimal' } });
	startSession(pi, ctx);
	await wait(50);

	const rendered = renderHeader(ctx);
	assert.equal(rendered.length, 3, 'minimal is a three-row box');
	assert.ok(!rendered.join('\n').includes('████'));
});

/* The mark is LOON's own switch: gentle-pi's showTextLogo never reaches it. */

const markRows = (lines: string[]) => lines.filter((line) => line.includes('███')).length;

test('the mark is drawn by default, whatever gentle-pi’s files say', async () => {
	const { pi, ctx } = boot();
	startSession(pi, ctx);
	await wait(50);
	assert.equal(markRows(renderHeader(ctx)), 4);
});

test('mark off hides the mark and mark on brings it back', async () => {
	const { pi, ctx, config } = boot();
	startSession(pi, ctx);
	await wait(50);
	assert.equal(markRows(renderHeader(ctx)), 4);

	// The menu writes the same key this test writes: nothing else drives the mark.
	config.set({ loon: { ...DEFAULT_LOON_SETTINGS, mark: false } });
	config.emit();
	assert.equal(markRows(renderHeader(ctx)), 0, 'the mark survived mark off');

	config.set({ loon: { ...DEFAULT_LOON_SETTINGS, mark: true } });
	config.emit();
	assert.equal(markRows(renderHeader(ctx)), 4, 'the mark did not come back');
});

test('compact keeps the mark while the mark switch is on', async () => {
	const { pi, ctx } = boot({ gentle: { ...DEFAULT_GENTLE_SETTINGS, density: 'compact' } });
	startSession(pi, ctx);
	await wait(50);
	assert.equal(markRows(renderHeader(ctx)), 4);
	assert.equal(renderHeader(ctx).length, 9, 'two borders plus seven body rows');
});

test('the wallpaper accent paints the box and keeps the text roles themed', async () => {
	const { pi, ctx, config } = boot({ loon: { ...DEFAULT_LOON_SETTINGS, accent: 'wallpaper' } });
	config.wallpaperRgb = [155, 72, 74];
	startSession(pi, ctx);
	await wait(50);

	const rendered = renderHeader(ctx).join('\n');
	assert.ok(rendered.includes('\x1b[38;2;155;72;74m'), 'the wallpaper colour was not painted');
	assert.ok(!rendered.includes('\x1b[38;2;255;118;195m'), 'gentle-pi\'s pink leaked into the wallpaper accent');
});

/* The accent setting decides on its own: no theme name may override it. */

const LOON_ACCENT_ROLE = '\x1b[38;5;109m';
const WALLPAPER_RAW = '\x1b[38;2;155;72;74m';

test('the theme accent wins over the wallpaper while the generated theme is active', async () => {
	const { pi, ctx, config } = boot({ loon: { ...DEFAULT_LOON_SETTINGS, accent: 'theme' } });
	config.wallpaperRgb = [155, 72, 74];
	startSession(pi, ctx);
	await wait(50);

	const rendered = renderForTheme(ctx, { ...ansiTheme(), name: WALLPAPER_THEME_NAME }).join('\n');
	assert.ok(rendered.includes(LOON_ACCENT_ROLE), 'the theme accent was not painted');
	assert.ok(!rendered.includes(WALLPAPER_RAW), 'the wallpaper colour overrode the theme accent');
});

test('the wallpaper setting paints the wallpaper colour while the generated theme is active', async () => {
	const { pi, ctx, config } = boot({ loon: { ...DEFAULT_LOON_SETTINGS, accent: 'wallpaper' } });
	config.wallpaperRgb = [155, 72, 74];
	startSession(pi, ctx);
	await wait(50);

	const rendered = renderForTheme(ctx, { ...ansiTheme(), name: WALLPAPER_THEME_NAME }).join('\n');
	assert.ok(rendered.includes(WALLPAPER_RAW), 'the wallpaper colour was not painted');
	assert.ok(!rendered.includes(LOON_ACCENT_ROLE), 'the theme accent leaked into the wallpaper setting');
});

test('a foreign theme keeps its own accent under accent: theme', async () => {
	const { pi, ctx, config } = boot({
		loon: { ...DEFAULT_LOON_SETTINGS, accent: 'theme' },
		gentle: { ...DEFAULT_GENTLE_SETTINGS, accentColor: 'cyan' },
	});
	config.wallpaperRgb = [155, 72, 74];
	startSession(pi, ctx);
	await wait(50);

	const rendered = renderForTheme(ctx, { ...ansiTheme({ accent: 25 }), name: 'Gentle' }).join('\n');
	assert.ok(rendered.includes('\x1b[38;5;25m'), 'the foreign theme accent was not painted');
	assert.ok(!rendered.includes(WALLPAPER_RAW), 'the wallpaper colour replaced a foreign theme accent');
});

test('accent: banner still paints gentle-pi’s colour while the generated theme is active', async () => {
	const { pi, ctx, config } = boot({
		loon: { ...DEFAULT_LOON_SETTINGS, accent: 'banner' },
		gentle: { ...DEFAULT_GENTLE_SETTINGS, accentColor: 'cyan' },
	});
	config.wallpaperRgb = [155, 72, 74];
	startSession(pi, ctx);
	await wait(50);

	const rendered = renderForTheme(ctx, { ...ansiTheme(), name: WALLPAPER_THEME_NAME }).join('\n');
	assert.ok(rendered.includes('\x1b[38;2;95;210;255m'), 'the gentle-pi colour was not painted');
});
test('an unreadable wallpaper accent falls back to the theme', async () => {
	const { pi, ctx, config } = boot({ loon: { ...DEFAULT_LOON_SETTINGS, accent: 'wallpaper' } });
	config.wallpaperRgb = undefined;
	startSession(pi, ctx);
	await wait(50);

	assert.ok(!renderHeader(ctx).join('\n').includes('\x1b[38;2;'), 'the theme accent was overridden by nothing');
});

test('a wallpaper change repaints a running session', async () => {
	const { pi, ctx, config } = boot({ loon: { ...DEFAULT_LOON_SETTINGS, accent: 'wallpaper' } });
	config.wallpaperRgb = [155, 72, 74];
	startSession(pi, ctx);
	await wait(50);
	assert.ok(renderHeader(ctx).join('\n').includes('\x1b[38;2;155;72;74m'));

	// The accent file was replaced: the watcher reports it, the header recolours.
	config.wallpaperRgb = [30, 144, 255];
	config.emit();
	const rendered = renderHeader(ctx).join('\n');
	assert.ok(rendered.includes('\x1b[38;2;30;144;255m'), 'the new wallpaper colour was not painted');
	assert.ok(!rendered.includes('\x1b[38;2;155;72;74m'), 'the old wallpaper colour is still on screen');
});

/* S6/S8: the generated theme, and the banner following it. */

test('the theme is generated on session start and again when the wallpaper changes', async () => {
	const { pi, ctx, config } = boot();
	config.wallpaperRgb = [213, 169, 240];
	startSession(pi, ctx);
	await wait(50);
	assert.deepEqual(config.themeCalls, [[213, 169, 240]], 'the theme was not generated from the accent');

	config.wallpaperRgb = [30, 144, 255];
	config.emit();
	assert.deepEqual(config.themeCalls, [[213, 169, 240], [30, 144, 255]], 'a wallpaper change did not regenerate the theme');
});

test('the watcher ignores a change that resolves to the same settings', async () => {
	const { pi, ctx, config } = boot();
	startSession(pi, ctx);
	await wait(50);
	const before = ctx.ui.calls.length;

	config.emit();
	assert.equal(ctx.ui.calls.length, before, 'an unchanged config repainted the banner');
});

test('shutdown stops the watcher', async () => {
	const { pi, ctx, config } = boot();
	startSession(pi, ctx);
	await wait(50);
	for (const handler of pi.handlers.get('session_shutdown') ?? []) handler({}, ctx);
	assert.equal(config.disposed(), 1);
});

interface FakeClock {
	now(): number;
	setInterval(callback: () => void, ms: number): unknown;
	clearInterval(handle: unknown): void;
	advance(ms: number): void;
	running(): boolean;
}

/** A clock the test steps by hand, so the watchdog loop needs no real timers. */
function fakeClock(): FakeClock {
	let now = 0;
	const timers = new Set<() => void>();
	return {
		now: () => now,
		setInterval: (callback) => {
			timers.add(callback);
			return callback;
		},
		clearInterval: (handle) => {
			timers.delete(handle as () => void);
		},
		advance(ms) {
			now += ms;
			for (const callback of [...timers]) callback();
		},
		running: () => timers.size > 0,
	};
}

test('the watchdog re-asserts while the header never paints', () => {
	const clock = fakeClock();
	const health = { lastRenderAt: 0 };
	let asserts = 0;
	const watchdog = new HeaderWatchdog(() => {
		asserts += 1;
	}, health, clock);
	watchdog.start();

	for (let tick = 0; tick < 12; tick += 1) clock.advance(WATCHDOG_CONFIG.tickMs);
	assert.ok(asserts >= 2, 'expected re-asserts, got ' + asserts);
	assert.ok(clock.running(), 'the watchdog stopped while the header was still unpainted');
});

test('the watchdog re-asserts when a later registration takes the header over', () => {
	const clock = fakeClock();
	const health = { lastRenderAt: 0 };
	let asserts = 0;
	const watchdog = new HeaderWatchdog(() => {
		asserts += 1;
	}, health, clock);
	watchdog.start();

	for (let tick = 0; tick < 10; tick += 1) {
		clock.advance(WATCHDOG_CONFIG.tickMs);
		health.lastRenderAt = clock.now();
	}
	assert.equal(asserts, 0, 'the watchdog re-asserted a header it owned');

	for (let tick = 0; tick < 6; tick += 1) clock.advance(WATCHDOG_CONFIG.tickMs);
	assert.equal(asserts, 1, 'expected one reclaim, got ' + asserts);

	health.lastRenderAt = clock.now();
	for (let tick = 0; tick < 8; tick += 1) clock.advance(WATCHDOG_CONFIG.tickMs);
	assert.equal(asserts, 1, 'the watchdog kept re-asserting after it had reclaimed the header');
	assert.equal(clock.running(), false, 'the watchdog did not stop after the reclaim painted');
});

test('the watchdog leaves a header that keeps painting alone', () => {
	const clock = fakeClock();
	const health = { lastRenderAt: 0 };
	let asserts = 0;
	const watchdog = new HeaderWatchdog(() => {
		asserts += 1;
	}, health, clock);
	watchdog.start();

	for (let tick = 0; tick < 30; tick += 1) {
		clock.advance(WATCHDOG_CONFIG.tickMs);
		health.lastRenderAt = clock.now();
	}

	assert.equal(asserts, 0, 'the watchdog re-asserted a painted header');
});

test('the watchdog gives up at the ceiling', () => {
	const clock = fakeClock();
	const health = { lastRenderAt: 0 };
	const watchdog = new HeaderWatchdog(() => {}, health, clock);
	watchdog.start();
	assert.ok(clock.running());

	for (let tick = 0; tick < Math.ceil(WATCHDOG_CONFIG.windowMs / WATCHDOG_CONFIG.tickMs) + 2; tick += 1) {
		clock.advance(WATCHDOG_CONFIG.tickMs);
	}
	assert.equal(clock.running(), false, 'the watchdog never stopped at its ceiling');
});

test('the extension stops re-asserting while the banner is disabled', async () => {
	const clock = fakeClock();
	const { pi, ctx } = boot({ loon: { ...DEFAULT_LOON_SETTINGS, enabled: false }, gentle: DEFAULT_GENTLE_SETTINGS }, clock);
	startSession(pi, ctx);
	await wait(50);

	const before = ctx.ui.calls.length;
	for (let tick = 0; tick < 20; tick += 1) clock.advance(WATCHDOG_CONFIG.tickMs);
	assert.equal(ctx.ui.calls.length, before, 'the watchdog re-asserted while the banner was off');
});

test('the watchdog still defends the banner when the bar moves down', async () => {
	// The banner is on top and a later registration can take the slot, whatever
	// gentle-pi's own placement says.
	const clock = fakeClock();
	const { pi, ctx } = boot({ gentle: { ...DEFAULT_GENTLE_SETTINGS, headerPlacement: 'below-input' } }, clock);
	startSession(pi, ctx);
	await wait(50);

	const before = ctx.ui.calls.length;
	for (let tick = 0; tick < 12; tick += 1) clock.advance(WATCHDOG_CONFIG.tickMs);
	assert.ok(ctx.ui.calls.length > before, 'the banner was left undefended under below-input');
});
