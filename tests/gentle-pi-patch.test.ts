import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	ANCHORS,
	GENTLE_PI_VERSION,
	apply,
	isMarked,
	planRestore,
	report,
	revert,
	PATCH_MARKER,
	TARGETS,
	anchorsFit,
	classify,
	defaultPaths,
	installedVersion,
	md5,
	diagnoseAnchors,
	patchText,
	verifyPatched,
	type TargetSpec,
} from '../scripts/gentle-pi-patch.ts';
import { pristineSource, readPristine } from './support/pristine.ts';

/** The committed records: digests, not bytes. */
const FIXTURES = join(dirname(new URL(import.meta.url).pathname), 'fixtures');

const spec = (file: string, text: string, anchors: string[]): TargetSpec => {
	const base: TargetSpec = {
		file,
		md5: md5(text),
		edits: anchors.map((anchor) => ({ anchor, replacement: anchor + '\n// ' + PATCH_MARKER })),
	};
	// Mirror the tool's contract: a patched state is decided by the bytes written.
	const patched = patchText(text, base);
	return patched.ok ? { ...base, md5Patched: md5(patched.text) } : base;
};

const shellFixture = ['// head', ANCHORS.shellInit, '// between', ANCHORS.shellSource, ANCHORS.shellAccent, ANCHORS.shellColor, '// preview', ANCHORS.shellCardPreview, '// tail', '', 'export class Editor {', ANCHORS.shellMouse, '}'].join('\n');
const bannerFixture = ['// head', ANCHORS.bannerEvent, '// body', ANCHORS.bannerConfig, '// tail'].join('\n');

test('the patch targets the gentle-pi build it was written for', () => {
	assert.equal(GENTLE_PI_VERSION, '5.1.0');
	assert.deepEqual(
		TARGETS.map((target) => [target.file, target.md5]),
		[
			['extensions/gentle-shell.ts', '23dd2dff9a85eafe63a2e90c89c58f32'],
			// The view is patched only to hand each row the width it really has.
			['lib/visual-customize-view.ts', '796675ca3e18faf5c575d91317859706'],
			['extensions/startup-banner.ts', '118a44346e3ea28e15256749fd0e8a53'],
			// The header bar's brand gives way to a theme LOON generated.
			['lib/shell-bar.ts', 'd9f1ba2b5f15958359557f19d576873b'],
			// Card style loon: the enum and the geometry that cards, panels and the bar read.
			['lib/shell-card.ts', 'ff25d76d3108c169eb88a4a57aa280d7'],
			['lib/card-style-policy.ts', '2833f69f68273d351a09fd1d39424756'],
			// The prompt band picks its geometry by style name, so loon needs this file too.
			['lib/shell-prompt.ts', 'b378f18732ac26107f20879f1254c83c'],
		],
	);
});

test('a file is classified by what it is', () => {
	const shell = spec('shell.ts', shellFixture, [ANCHORS.shellInit, ANCHORS.shellSource, ANCHORS.shellAccent, ANCHORS.shellColor]);
	assert.equal(classify(undefined, shell), 'missing');
	assert.equal(classify(shellFixture, shell), 'clean');
	assert.equal(classify('something else entirely', shell), 'different-version');
	const result = patchText(shellFixture, shell);
	assert.ok(result.ok);
	assert.equal(classify(result.text, shell), 'patched');
});

test('the patch is idempotent', () => {
	const shell = spec('shell.ts', shellFixture, [ANCHORS.shellInit, ANCHORS.shellSource, ANCHORS.shellAccent, ANCHORS.shellColor]);
	const first = patchText(shellFixture, shell);
	assert.ok(first.ok);
	assert.equal(first.changed, true);

	const second = patchText(first.text, shell);
	assert.ok(second.ok);
	assert.equal(second.changed, false, 'applying twice changed the file again');
	assert.equal(second.text, first.text);
});

test('an anchor that is missing or repeated refuses instead of half-patching', () => {
	const missing = spec('shell.ts', 'no anchors here', [ANCHORS.shellSource]);
	const missingResult = patchText('no anchors here', missing);
	assert.equal(missingResult.ok, false);
	if (!missingResult.ok) assert.match(missingResult.reason, /appears 0 time/);

	const doubled = shellFixture + '\n' + ANCHORS.shellSource;
	const doubledResult = patchText(doubled, spec('shell.ts', doubled, [ANCHORS.shellSource]));
	assert.equal(doubledResult.ok, false);
	if (!doubledResult.ok) assert.match(doubledResult.reason, /appears 2 time/);
});

test('the banner patch never installs while LOON\'s source is readable', () => {
	const banner = TARGETS.find((target) => target.file === 'extensions/startup-banner.ts')!;
	const result = patchText(bannerFixture, banner);
	assert.ok(result.ok);
	const text = result.text;

	assert.ok(text.includes(PATCH_MARKER));
	assert.ok(text.includes('async function readLoonBannerSource()'));
	// LOON owns every look it can name: its own header, the rose it paints itself, and off.
	// Installing in any of them means gentle-pi takes the slot at session_start and paints a
	// header LOON then has to reclaim; only an unreadable setting fails open to this banner.
	assert.ok(
		text.includes('if (loonBannerSource === "loon" || loonBannerSource === "rose" || loonBannerSource === "off") return;'),
		'the early return lets gentle-pi install while LOON owns the header',
	);
	assert.ok(
		text.indexOf('readLoonBannerSource') < text.indexOf(ANCHORS.bannerEvent),
		'the helper must be declared before the session_start handler',
	);
	assert.ok(text.includes('loon-tui.json'), 'the source is read from LOON\'s own file');
	// Fail-open, exactly where it belongs: no source at all (missing or unreadable file) must
	// still let this banner paint, or an unpatched LOON is left with no header.
	assert.ok(
		text.includes('return typeof source === "string" ? source : undefined;'),
		'the helper no longer fails open to gentle-pi when LOON\'s setting is unreadable',
	);
});

test('the menu drops gentle-pi\'s rose and text-logo toggles and keeps the source, one row per setting', () => {
	const shell = TARGETS.find((target) => target.file === 'extensions/gentle-shell.ts')!;
	const result = patchText(shellStand(), shell);
	assert.ok(result.ok);
	const text = result.text;

	// The rose art and the text logo are not settings any more: LOON paints the rose itself and
	// its renderer reads neither key, so the two toggle rows were switches that governed
	// nothing. They are gone from the patched menu, and the patch writes no banner config for
	// them - "always on" is the absence of a switch, not a stored value.
	assert.equal(text.includes('["Banner rose", "showRose"]'), false, 'the native rose/text-logo loop survived');
	assert.equal(text.includes('showRose'), false, 'a rose toggle row survived');
	assert.equal(text.includes('showTextLogo'), false, 'a text-logo toggle row survived');
	assert.equal(text.includes('banner[key]'), false, 'a row still toggles one of gentle-pi\'s banner keys');
	assert.equal(text.includes('() => loonBannerSource === "rose",'), false, 'the removed rows left a predicate behind');
	// The source is the one switch the category keeps, and its three values stay offered.
	assert.equal(text.split('for (const source of ["loon", "rose", "off"] as const) add(').length - 1, 1, 'the source rows are not in the list');
	assert.ok(text.includes('saveLoonBannerSource(source)'), 'the choice is not persisted');
	assert.equal(text.includes('const LOON_BANNER_SOURCES'), false, 'the cycling list survived');
	assert.ok(text.includes('rename('), 'the settings write is not atomic');
});

test('the real installed files still match the anchors, when they are here', () => {
	const paths = defaultPaths();
	for (const target of TARGETS) {
		const path = join(paths.install, target.file);
		if (!existsSync(path)) {
			assert.ok(true, 'gentle-pi is not installed here; nothing to compare');
			continue;
		}
		const text = readFileSync(path, 'utf8');
		const state = classify(text, target);
		assert.ok(
			state === 'clean' || state === 'patched' || state === 'patched-v1',
			`${target.file} is ${state}: the anchors no longer match the installed build`,
		);
		if (state === 'clean') assert.ok(anchorsFit(text, target), 'an anchor is not exactly once');
		if (state === 'patched-v1') {
			// A legacy digest classified the file, not the anchors: an older patch that only
			// rewrote the text a replacement carries - extensions/startup-banner.ts changes the
			// guard and nothing else - leaves every anchor in place. What a legacy file must
			// still be is ours, and the anchors it should match are the ones its own edit set
			// keeps, so a misclassified pristine file cannot pass here.
			assert.ok(isMarked(text, target), target.file + ': a v1 file does not carry the patch marker');
			const keepsAnchors = target.edits.every((edit) => edit.replacement.includes(edit.anchor));
			assert.equal(anchorsFit(text, target), keepsAnchors, target.file + ': the v1 patch and its anchors disagree');
		}
	}
});

/* S7: the state machine, including the upgrade over our own previous patch. */

const shellSpec = TARGETS.find((target) => target.file === 'extensions/gentle-shell.ts')!;

function shellStand(): string {
	// Every anchor of the target stands inside something that parses, because the gate
	// imports the bytes it is about to write: a method anchor needs a method, an interface
	// field needs an interface, a property needs an object. The import anchor cannot be a
	// real import here - this stand-in is not a package, and a bare import of an absent file
	// would make the gate refuse it - so it is held as the text the anchor is made of.
	return [
		'export default async function stand() {', ANCHORS.shellAdd, ANCHORS.shellInit, '// between', ANCHORS.shellSource, ANCHORS.shellAccent, ANCHORS.shellColor, '// preview', ANCHORS.shellCardPreview, '// the prompt owner', ANCHORS.shellMarksScope, '}',
		'',
		`const STAND_IMPORT = '${ANCHORS.shellMarksImport}';`,
		'',
		'interface StandDeps {', ANCHORS.shellMarksDeps, '}',
		'',
		'function standDeps(): StandDeps {', '\treturn {', ANCHORS.shellMarksFactory, '\t};', '}',
		'',
		'function standRenderRequest() {', '\tconst tui = { requestRender: () => {} };', '\tconst ctx = { ui: {}, sessionManager: { getSessionId: () => undefined } };', ANCHORS.shellMarksRequest, '}',
		'',
		'export class Editor {', ANCHORS.shellMouse, 'render() {', '\t\tconst options = {', ANCHORS.shellMarksFrame, '\t\t};', ANCHORS.shellMarksTopRows, '}', '}',
		'',
	].join('\n');
}

function bannerStand(): string {
	return ['export default function stand(pi: any) {', ANCHORS.bannerEvent, '// body', ANCHORS.bannerConfig, '  });', '}', ''].join('\n');
}

test('a file patched by the previous version is reported as patched-v1', () => {
	const pristine = shellStand();
	const v1 = pristine.replace(ANCHORS.shellSource, '// LOON banner patch v1\n// Banner: loon');
	const specWithV1: TargetSpec = { ...shellSpec, md5: md5(pristine), md5PatchedV1: [md5(v1)] };
	assert.equal(classify(v1, specWithV1), 'patched-v1');

	const v2 = patchText(pristine, shellSpec);
	assert.ok(v2.ok);
	const specWithV2: TargetSpec = { ...shellSpec, md5: md5(pristine), md5Patched: md5((v2 as { text: string }).text) };
	assert.equal(classify((v2 as { text: string }).text, specWithV2), 'patched');
});

test('a patched file edited afterwards is a different version, not ours', () => {
	const pristine = shellStand();
	const v2 = patchText(pristine, shellSpec);
	assert.ok(v2.ok);
	const edited = (v2 as { text: string }).text + '// someone edited this after patching\n';
	const specWithV2: TargetSpec = { ...shellSpec, md5: md5(pristine), md5Patched: md5((v2 as { text: string }).text) };
	assert.equal(classify(edited, specWithV2), 'different-version');
	assert.equal(isMarked(edited, specWithV2), true, 'the refusal should be able to explain itself');
});

test('the view hands each row the width it really has', () => {
	const view = TARGETS.find((target) => target.file === 'lib/visual-customize-view.ts');
	assert.ok(view, 'the view target is missing');
	const result = patchText(
		'\tlabel: string | (() => string);\n\t\t\tconst item = navOnly ? this.categories[start + i] : row ? typeof row.label === "function" ? row.label() : row.label : undefined;\n',
		view!,
	);
	assert.ok(result.ok);
	const text = (result as { text: string }).text;
	assert.ok(text.includes('label: string | ((width?: number) => string);'), 'the label type does not take a width');
	assert.ok(text.includes('row.label(rightWidth)'), 'the view never passes the row width');
});

test('the v2 values join the Banner color setting and return the accent to banner', () => {
	const result = patchText(shellStand(), shellSpec);
	assert.ok(result.ok);
	const text = result.text;

	assert.ok(text.includes('Banner color: wallpaper (LOON)'), 'the (LOON) marker is missing from the label');
	assert.ok(text.includes('Wallpaper accent'), 'the preview title is missing');
	assert.ok(text.includes('saveLoonAccent("wallpaper")'), 'the row does not store the choice');
	// Choosing a named colour has to return the accent to gentle-pi, or picking pink after
	// wallpaper is a no-op. It belongs in the native row's run, not in a duplicate row.
	assert.ok(
		text.includes('await saveLoonAccent("banner")'),
		'the four named colours must return the accent to gentle-pi',
	);
	assert.equal(
		text.split('for (const color of BANNER_COLORS)').length - 1,
		1,
		'a second copy of the native colour loop is a second row for one setting',
	);
	// The theme accent is a menu value too: without it the only way to ask for it is
	// a command, and the commands are going away.
	assert.ok(text.includes('Banner color: theme (LOON)'), 'the theme accent has no value in the menu');
	assert.ok(text.includes('explicitChoice("Banner color", "theme"'), 'the theme value is not a choice');
	assert.ok(text.includes('explicitChoice("Banner color", "wallpaper"'), 'the wallpaper value is not a choice');
	// One current mark per row, and one rule behind it. A frame showed pink and wallpaper
	// both filled: the descriptor and the label each had their own idea of "current". Both
	// now read the same helper, which is defined once.
	assert.equal(
		text.split('const loonBannerColorCurrent = (color: string) =>').length - 1,
		1,
		'the current-colour rule is not defined exactly once',
	);
	assert.equal(
		text.split('loonBannerColorCurrent(color)').length - 1,
		2,
		'the label and the descriptor must both read the one rule',
	);
	assert.ok(
		!text.includes('${banner.color === color ? " (current)" : ""}'),
		'the label kept a second definition of current',
	);
	assert.ok(text.includes('await saveLoonAccent("theme")'), 'the theme value does not store the choice');
	assert.ok(
		text.includes('async (accent: "theme" | "banner" | "wallpaper")'),
		'the menu cannot store the theme accent at all',
	);
	assert.ok(text.includes('accent.txt'), 'the wallpaper accent is not read');
	// The mark row is gone: LOON always paints its mark, and a switch nothing reads is the
	// "por las puras" the owner asked to delete. Nothing writes the setting either.
	assert.equal(text.includes('explicitChoice("Mark"'), false, 'the mark row survived');
	assert.equal(text.includes('Mark saved.'), false, 'the mark row still reports a save');
	assert.equal(text.includes('mark: mark === "on"'), false, 'the mark row still writes the setting');
});

/** Why this machine cannot check pristine bytes, or undefined when it can. */
function pristineSourceSkip(): string | undefined {
	const resolved = pristineSource();
	return resolved.ok ? undefined : resolved.reason;
}

/* The structural rule that keeps the flat menu from coming back. gentle-pi 4.9.0 groups rows
 * by the setting they name: one row per setting, one radio per value. A row without that
 * descriptor is its own row, so adding rows without it is how five settings became seven
 * loose values with no radios. */
test('every Banner row names its setting, and each setting is one row', { skip: pristineSourceSkip() }, () => {
	const source = pristineSource();
	if (!source.ok) return;
	const shell = TARGETS.find((target) => target.file === 'extensions/gentle-shell.ts')!;
	const patched = patchText(readPristine(source.source, shell.file), shell);
	assert.ok(patched.ok);
	const text = patched.text;
	const start = text.indexOf('category = "Banner";');
	const end = text.indexOf('category = "Themes";');
	assert.ok(start > 0 && end > start, 'the Banner section is not where the patch expects it');
	const section = text.slice(start, end);

	// Every add( call in the section must hand gentle-pi a setting descriptor. A call
	// without one renders as its own row, which is the shape this patch must never ship.
	const calls = section.split('add(').length - 1;
	const described = section.split('explicitChoice(').length - 1 + section.split('{ setting: "').length - 1;
	assert.equal(described, calls, 'a Banner row names no setting, so it draws as a loose row of its own');
	assert.ok(calls >= 4, 'the Banner section lost rows: ' + calls);

	// Two settings and no third: the source, and the colour that carries gentle-pi's four
	// named values plus LOON's theme and wallpaper accents. The rose and text-logo toggles
	// and the mark row are gone - those features are always on and have no switch.
	const settings = new Set<string>();
	for (const match of section.matchAll(/setting: "([^"]+)"/g)) settings.add(match[1]!);
	for (const match of section.matchAll(/explicitChoice\("([^"]+)"/g)) settings.add(match[1]!);
	assert.deepEqual([...settings].sort(), ['Banner color', 'Banner source']);
	// Those two sites must sit next to the native colours, or the layout cannot draw them
	// as one row: the values are grouped by adjacency as well as by name.
	const nativeColors = text.indexOf('for (const color of BANNER_COLORS)');
	const themeValue = text.indexOf('Banner color: theme (LOON)');
	const themes = text.indexOf('category = "Themes";');
	assert.ok(nativeColors < themeValue && themeValue < themes, 'the LOON colour values are not adjacent to the native ones');

	// No switch for a feature that is always on: no rose toggle, no text-logo toggle, no mark.
	// The rows are what the menu draws; gentle-pi's own `bannerPreview()` sits above them and
	// is stock code - it still reads showRose/showTextLogo to describe gentle-pi's banner, and
	// the patch must leave it alone.
	const rows = section.slice(section.indexOf('for (const source of ["loon", "rose", "off"] as const) add('));
	for (const gone of ['showRose', 'showTextLogo', 'explicitChoice("Mark"', 'Mark:']) {
		assert.equal(rows.includes(gone), false, 'the Banner rows still offer ' + gone);
	}
	assert.ok(section.includes('${next.showRose ? '), 'the stock banner preview was rewritten');
});

/* The truth table, measured from the predicates the patch writes. A row that governs nothing
 * is the defect the owner called "por las puras": it offers a setting the current banner
 * source never reads. A row that only appears after reopening the menu is the other defect:
 * the menu is built once, so a build-time `if` froze the rows into the source the session
 * started with. Each group below therefore carries a `visible()` predicate, which
 * lib/visual-customize-view.ts re-reads on every render; the sets below are the exact rows
 * the menu must draw in each state. */
test('each banner source draws exactly the rows that govern it', { skip: pristineSourceSkip() }, () => {
	const source = pristineSource();
	if (!source.ok) return;
	const shell = TARGETS.find((target) => target.file === 'extensions/gentle-shell.ts')!;
	const patched = patchText(readPristine(source.source, shell.file), shell);
	assert.ok(patched.ok);
	const text = patched.text;
	const start = text.indexOf('category = "Banner";');
	const end = text.indexOf('category = "Themes";');
	assert.ok(start > 0 && end > start);
	const section = text.slice(start, end);

	// One entry per group of rows, in the order the menu offers them. A group owns the text up
	// to the next one, so its settings and its own predicate are both inside its chunk: the
	// rows are template literals full of ${}, and counting braces would break the nest.
	const STARTS = [
		'for (const source of ["loon", "rose", "off"] as const) add(',
		'for (const color of BANNER_COLORS) add(',
		'() => "Banner color: theme (LOON)"',
		'() => "Banner color: wallpaper (LOON)"',
	];
	const at = STARTS.map((needle) => section.indexOf(needle));
	for (const [index, position] of at.entries()) {
		assert.ok(position >= 0, 'the Banner group this test knows about is gone: ' + STARTS[index]);
	}
	const blocks = at.map((position, index) => {
		const body = section.slice(position, index + 1 < at.length ? at[index + 1] : section.length);
		const is = /\(\) => loonBannerSource === "(\w+)"/.exec(body);
		const not = /\(\) => loonBannerSource !== "(\w+)"/.exec(body);
		return {
			body,
			predicate: is?.[0] ?? not?.[0],
			// A group without a predicate is drawn in every state.
			needs: is !== null ? (state: string) => state === is[1]! : not !== null ? (state: string) => state !== not[1]! : () => true,
		};
	});

	// Exactly one group is unconditional - the switch, the only way back from off - and each
	// of the others hands its predicate to add(), which puts it on the row.
	assert.deepEqual(blocks.map((block) => block.predicate), [
		undefined,
		'() => loonBannerSource !== "off"',
		'() => loonBannerSource === "loon"',
		'() => loonBannerSource === "loon"',
	]);
	// Nothing may be gated while the menu is being built: that guard is what froze the rows.
	assert.equal(/if \(loonBannerSource /.test(section), false, 'a Banner row is gated while the menu is built');
	// And no row may offer a switch for something that is always on. Measured on the rows
	// themselves: gentle-pi's stock `bannerPreview()` above them still reads both flags.
	const rows = section.slice(section.indexOf('for (const source of ["loon", "rose", "off"] as const) add('));
	for (const gone of ['showRose', 'showTextLogo', 'explicitChoice("Mark"', 'Mark:']) {
		assert.equal(rows.includes(gone), false, 'the Banner menu still offers ' + gone);
	}

	// Every setting a chunk names, from the two shapes the patch writes: a literal choice and a
	// native setting descriptor. (gentle-pi's own `["Banner rose", "showRose"]` table was the
	// third shape; the patch removes it, and the absence assertions below pin that.)
	const settingsIn = (chunk: string): string[] => [
		...chunk.matchAll(/explicitChoice\("([^"]+)"/g),
		...chunk.matchAll(/setting: "([^"]+)"/g),
	].map((match) => match[1]!);

	const visible = (state: string) => {
		const shown = blocks.filter((block) => block.needs(state)).map((block) => block.body);
		return {
			names: [...new Set(shown.flatMap((chunk) => settingsIn(chunk)))].sort(),
			// The native colour loop renders one value per BANNER_COLORS entry; LOON's two
			// accents are single values.
			colours: shown.reduce((total, chunk) => total + (chunk.includes('BANNER_COLORS') ? 4 : 0)
				+ chunk.split('explicitChoice("Banner color", "').length - 1, 0),
		};
	};

	// LOON paints: its source and its six colours (four native, theme and wallpaper).
	assert.deepEqual(visible('loon'), { names: ['Banner color', 'Banner source'], colours: 6 });
	// LOON paints the rose under this source too, with LOON's own renderer: the same rows, and
	// no rose toggle, because the rose is always on.
	assert.deepEqual(visible('rose'), { names: ['Banner color', 'Banner source'], colours: 4 });
	// Nothing paints: only the switch that can turn something back on.
	assert.deepEqual(visible('off'), { names: ['Banner source'], colours: 0 });

	// The switch is the way out of every state, so its three values are always built, whatever
	// the current source is - and no predicate sits in front of them.
	assert.equal(section.split('for (const source of ["loon", "rose", "off"] as const) add(').length - 1, 1);
	assert.equal(section.split('Banner source: ${source}').length - 1, 1);

	// The predicates must read the binding the switch writes, or the menu would keep answering
	// from the snapshot it took at build time: `let`, assigned by saveLoonBannerSource on every
	// choice. That pair is the whole fix - one variable, read per render.
	assert.match(text, /let loonBannerSource: "loon" \| "rose" \| "off" =/);
	assert.match(
		text,
		/const saveLoonBannerSource = async \(source: "loon" \| "rose" \| "off"\) => \{\n\t*await writeLoonSettings\(\{ \.\.\.loonSettings, source \}\);\n\t*loonBannerSource = source;/,
		'saveLoonBannerSource does not update the variable the predicates read',
	);
	// And the predicate has to travel through the row object, which is what the view reads.
	assert.ok(text.includes('visible?: CustomizeRow["visible"]'), 'the row builder cannot carry a predicate');
	assert.ok(text.includes('rows.push({ category, label, preview, choice, visible, action'), 'the predicate never reaches the row');
});

/**
 * One stand-in file per target, holding that target's anchors in order: enough for
 * the anchor scan, not a module the loader could import - the drift path never
 * reaches the loader, which is the point of the case.
 */
function standFor(target: TargetSpec): string {
	return ['// head', ...target.edits.map((edit) => edit.anchor), '// tail'].join('\n');
}

/** Run a function with the two console channels captured, in order. */
function captureOutput(run: () => number): { code: number; output: string } {
	const lines: string[] = [];
	const log = console.log;
	const error = console.error;
	console.log = (...args: unknown[]) => {
		lines.push(args.join(' '));
	};
	console.error = (...args: unknown[]) => {
		lines.push(args.join(' '));
	};
	try {
		return { code: run(), output: lines.join('\n') };
	} finally {
		console.log = log;
		console.error = error;
	}
}

test('a drifted target is refused with the file, the anchor and the address to fix', () => {
	for (const target of TARGETS) {
		const root = mkdtempSync(join(tmpdir(), 'loon-drift-'));
		const install = join(root, 'gentle-pi');
		const backups = join(root, 'backups');
		const pristine = standFor(target);
		// One byte inside the first anchor: what a gentle-pi update does to a target.
		const firstAnchor = target.edits[0]!.anchor;
		const at = pristine.indexOf(firstAnchor) + Math.floor(firstAnchor.length / 2);
		const drifted = pristine.slice(0, at) + 'X' + pristine.slice(at + 1);
		const spec: TargetSpec = { ...target, md5: md5(pristine) };
		const path = join(install, target.file);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, drifted);

		const { code, output } = captureOutput(() => apply({ install, backups }, [spec]));

		assert.equal(code, 2, target.file + ': a drifted target must be refused');
		assert.equal(readFileSync(path, 'utf8'), drifted, target.file + ': a refused apply rewrote the target');
		assert.ok(
			!existsSync(backups) || readdirSync(backups).length === 0,
			target.file + ': a refused apply wrote a backup',
		);
		assert.ok(output.includes(target.file), target.file + ': the failure does not name the target');
		assert.ok(output.includes(spec.md5), target.file + ': the failure does not print the expected md5');
		assert.ok(output.includes(md5(drifted)), target.file + ': the failure does not print the md5 it found');
		assert.ok(output.includes('pinned to ' + GENTLE_PI_VERSION), target.file + ': the failure does not name the pinned version');
		assert.ok(output.includes('nothing was written'), target.file + ': the failure does not say nothing was written');
		assert.ok(
			output.includes('scripts/gentle-pi-patch.ts:'),
			target.file + ': the failure does not point at the line that holds the anchor',
		);
		assert.ok(
			output.includes(firstAnchor.split('\n')[0]!.trim().slice(0, 40)),
			target.file + ': the failure does not show the anchor that stopped matching',
		);
	}
});

test('every anchor of every target reports where it lives', () => {
	// The first anchor of a file is rarely the one an update breaks: each one is moved
	// here, so an anchor that cannot be addressed - an array literal, say - is caught.
	for (const target of TARGETS) {
		for (const [index, edit] of target.edits.entries()) {
			const stand = standFor(target);
			const at = stand.indexOf(edit.anchor) + Math.max(1, Math.floor(edit.anchor.length / 2));
			const drifted = stand.slice(0, at) + 'X' + stand.slice(at + 1);
			const problems = diagnoseAnchors(drifted, target);
			const problem = problems.find((item) => item.anchor === edit.anchor);
			assert.ok(problem, target.file + ' edit ' + index + ': the broken anchor was not reported');
			assert.ok(problem.address, target.file + ' edit ' + index + ': the anchor has no address in the patch script');
			assert.match(problem.address, /^scripts\/gentle-pi-patch\.ts:\d+/);
			assert.ok(problem.expected.length > 0, target.file + ' edit ' + index + ': the anchor is not shown');
		}
	}
});

/* The band's row count is what pi's mouse model reads. The band opens with an empty
 * surface row, so every native row sits one lower and the editor subtracts exactly that
 * row - for both chromes, because both go through the same branch.
 *
 * This is a COUPLING GUARD, not a behavioural test: it matches the emitted source, with
 * comments stripped so a comment cannot satisfy it. There is no behavioural mouse test and
 * there cannot be one here - it would need pi's editor, which these tests replace with a
 * double - so what is checked is the pair that can desynchronise, with the numbers spelled
 * out. The general rule this guard taught: a guard that can pass without reading anything
 * is not a guard, so the match is asserted before the values are compared. */
test('the band opens with a row and the mouse shift follows it', () => {
	const shell = TARGETS.find((target) => target.file === 'extensions/gentle-shell.ts')!;
	const prompt = TARGETS.find((target) => target.file === 'lib/shell-prompt.ts')!;
	// Comments out first: a comment mentioning the string must not satisfy the guard.
	const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
	const replacements = (target: typeof shell) => target.edits.map((edit) => withoutComments(edit.replacement)).join('\n');
	const opensWithRow = /floatPromptRow\("", layout, options\.borderColor\),\s*floatPromptRow\(floatPromptHint/.test(replacements(prompt));
	const mouse = replacements(shell);
	// Two shapes are legitimate: one shift for every chrome, or a chrome-aware pair. Read
	// from whichever is there - and FAIL when neither is, because a guard that can pass
	// without reading anything is not a guard. That was the defect here: the numbers fell
	// back to 1 and 1, which is exactly what this geometry expects.
	const shared = /y: event\.y - (\d)/.exec(mouse);
	const perChrome = /const shift = layout\.chrome === "loon" \? (\d) : (\d)/.exec(mouse);
	assert.ok(shared ?? perChrome, 'the mouse row shift is not in the replacement any more');
	const loonShift = perChrome !== null ? Number(perChrome[1]) : Number(shared![1]);
	const floatShift = perChrome !== null ? Number(perChrome[2]) : Number(shared![1]);
	assert.deepEqual(
		{ loonShift, floatShift, opensWithRow },
		{ loonShift: 1, floatShift: 1, opensWithRow: true },
		'the band opens with an empty surface row, so both chromes must subtract exactly one mouse row',
	);
});

/* A digest nobody checks is a digest that drifts. The pristine 4.9.0 sources are NOT
 * committed - a whole foreign package once cost 6,900 of 7,779 reviewed lines - so they are
 * resolved at run time and hashed against the committed record before use. No source means a
 * visible skip with its reason; bytes that do not hash right are a failure. */
const PRISTINE = pristineSource();

test('every pinned digest is what the patch produces from the pristine file', { skip: !PRISTINE.ok && PRISTINE.reason }, () => {
	if (!PRISTINE.ok) return;
	for (const target of TARGETS) {
		const pristine = readPristine(PRISTINE.source, target.file);
		assert.equal(md5(pristine), target.md5, target.file + ': the fixture is not the pinned pristine build');
		const patched = patchText(pristine, target);
		assert.ok(patched.ok, target.file + ': the patch no longer applies to the pristine fixture');
		if (!patched.ok) continue;
		assert.equal(
			md5(patched.text),
			target.md5Patched,
			target.file + ': the pinned patched digest is not what the edits produce; recompute md5Patched or fix the edits',
		);
	}
});

/* The rule this one carries: an accepted digest that no recorded edit set reproduces is not
 * accepted. A legacy entry answers 'patched-v1', so accepting one that never existed would
 * mean telling an install it is a build we shipped when it is not. Each recorded entry names
 * the commit its edit set came from, measured over the full history
 * (git log --all --full-history); the table, for reading:
 *
*   24763fed  extensions/gentle-shell.ts   9ed24b0
 *   7da141c8  extensions/gentle-shell.ts   cd944eb
 *   8ae96c97  extensions/gentle-shell.ts   dc04964
 *   945363c3  extensions/gentle-shell.ts   a681ea2
 *   b1291948  extensions/gentle-shell.ts   fe8e6b0
 *   b808107a  extensions/gentle-shell.ts   ba881b4
 *   ec035980  extensions/gentle-shell.ts   bcbb260
 *   f389ce97  extensions/gentle-shell.ts   c163cb7
 *   79167d2c  extensions/startup-banner.ts cd944eb
 *   874f4ca1  lib/card-style-policy.ts     cd944eb
 *   36afe7b3  lib/shell-bar.ts             9d18d0b
 *   5b43e312  lib/shell-bar.ts             cd944eb
 *   c4392741  lib/shell-bar.ts             5c9b999
 *   463dc524  lib/shell-bar.ts             8417b23
 *   d8627700  extensions/gentle-shell.ts   3b33ceb
 *   0b550a34  lib/shell-prompt.ts          3b33ceb
 *   8dbecc2f  lib/shell-card.ts            709134f
 *   8f3460ef  lib/shell-card.ts            cd944eb
 *   040c2b8c  lib/shell-prompt.ts          3140819
 *   06182983  lib/shell-prompt.ts          fe8e6b0
 *   0d07a750  lib/shell-prompt.ts          3ba4f27
 *   2174a62f  lib/shell-prompt.ts          259fef0
 *   5bd10c13  lib/shell-prompt.ts          6d1e10c
 *   6ed83675  lib/shell-prompt.ts          a00f9a4
 *   993a7f22  lib/shell-prompt.ts          cd944eb
 *   ddb8bd74  lib/shell-prompt.ts          4af745c
 *   fa3cc525  lib/shell-prompt.ts          bcbb260
 *   23bb9997  lib/visual-customize-view.ts cd944eb
 *
 * The commit field is provenance, not a claim this test checks: it cannot, because the test
 * never reads git. What the test proves is the thing that matters here - the recorded edits
 * still reproduce the digest. Read the commit as 'where this set was taken from', never as a
 * guarantee that some object still exists today. */
test('every accepted digest is produced by the edit set recorded for it', { skip: !PRISTINE.ok && PRISTINE.reason }, async () => {
	if (!PRISTINE.ok) return;
	const accepted: Array<{ file: string; digest: string }> = [];
	for (const target of TARGETS) {
		accepted.push({ file: target.file, digest: target.md5Patched ?? '' });
		for (const digest of target.md5PatchedV1 ?? []) accepted.push({ file: target.file, digest });
	}

	// The lineage: the edit set that reproduced each accepted digest, recorded in the fixture
	// so this test reads no git. Recomputing needs only the pristine sources and these strings.
	const lineage = JSON.parse(readFileSync(join(FIXTURES, 'digest-lineage.json'), 'utf8')) as Array<{
		digest: string;
		file: string;
		commit: string;
		/** The pristine build this edit set was measured against. */
		pristine?: string;
		edits: Array<{ anchor: string; replacement: string }>;
	}>;
	const registered = new Set(lineage.map((entry) => entry.digest));
	const unregistered = accepted.filter((item) => !registered.has(item.digest));
	assert.deepEqual(
		unregistered,
		[],
		'accepted digests that no recorded edit set reproduces: ' + unregistered.map((item) => item.file + ' ' + item.digest.slice(0, 8)).join(', '),
	);
	const unused = lineage.filter((entry) => !accepted.some((item) => item.digest === entry.digest));
	assert.deepEqual(unused.map((entry) => entry.digest.slice(0, 8)), [], 'recorded edit sets for digests that are no longer accepted');

	// A digest may only be recomputed against the pristine bytes it came from: a patch
	// written for an older build cannot be reproduced from this one, and pretending
	// otherwise would be the lie this record exists to prevent.
	const current = lineage.filter((entry) => (entry.pristine ?? '4.5.1') === GENTLE_PI_VERSION);
	assert.ok(current.length > 0, 'no recorded edit set was measured against gentle-pi ' + GENTLE_PI_VERSION);
	for (const entry of lineage) {
		if ((entry.pristine ?? '4.5.1') !== GENTLE_PI_VERSION) continue;
		const pristine = readPristine(PRISTINE.source, entry.file);
		const patched = patchText(pristine, { file: entry.file, md5: '', edits: entry.edits } as TargetSpec);
		assert.ok(patched.ok, entry.digest.slice(0, 8) + ': the recorded edit set no longer applies to ' + entry.file);
		assert.equal(
			patched.ok ? md5(patched.text) : '',
			entry.digest,
			entry.file + ' ' + entry.digest.slice(0, 8) + ': the edit set of ' + entry.commit + ' does not produce it',
		);
	}
});

/* The other direction, and the reason the lists exist: a digest that already shipped has to
 * keep answering 'patched-v1', or whoever has that build installed is refused instead of
 * upgraded. The record is a fixture; the lists may only grow.
 *
 * The rule now: an accepted digest that no commit produces is not accepted. The record names
 * the commit that produced each one, and the next test recomputes it there. */
test('every digest that shipped is still accepted', () => {
	const recorded = JSON.parse(readFileSync(join(FIXTURES, 'patch-digests.json'), 'utf8')) as {
		version: string;
		targets: Record<string, { md5Patched: string; md5PatchedV1: string[] }>;
	};
	// The record is pinned to the build it was computed against. Bump the package and this
	// fails: the fixtures and the digests are then rebuilt from the unpatched package, which
	// is the only moment they may change.
	assert.equal(recorded.version, GENTLE_PI_VERSION, 'the digest record was computed against gentle-pi ' + recorded.version + ', this patch pins ' + GENTLE_PI_VERSION);
	// The installed package, not pi: its version is the build those bytes came from. Read
	// only when the package is there, so the test still runs on a machine without it.
	const installed = installedVersion(defaultPaths().install);
	if (installed !== undefined) {
		assert.equal(
			installed,
			recorded.version,
			'the installed gentle-pi is not the build the digest record was computed against',
		);
	}
	for (const target of TARGETS) {
		const past = recorded.targets[target.file];
		assert.ok(past, target.file + ' is missing from the digest record');
		const accepted = new Set<string>([target.md5Patched ?? '', ...(target.md5PatchedV1 ?? [])]);
		for (const digest of [past.md5Patched, ...past.md5PatchedV1]) {
			assert.ok(
				accepted.has(digest),
				target.file + ': ' + digest + ' shipped and is no longer accepted; an install at that build would be refused',
			);
		}
		const legacy = target.md5PatchedV1 ?? [];
		assert.equal(new Set(legacy).size, legacy.length, target.file + ': md5PatchedV1 repeats a digest');
		assert.ok(!legacy.includes(target.md5Patched ?? 'x'), target.file + ': the current digest is also listed as legacy');
	}
});

test('check shows the installed version beside the pinned one', async () => {
	const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
	const { join } = await import('node:path');
	const { tmpdir } = await import('node:os');

	const root = mkdtempSync(join(tmpdir(), 'loon-check-'));
	const install = join(root, 'gentle-pi');
	mkdirSync(join(install, 'extensions'), { recursive: true });
	const shellText = shellStand();
	writeFileSync(join(install, 'extensions', 'gentle-shell.ts'), shellText.replace('// head', '// head, edited by a newer gentle-pi'));
	// A build that is not the pinned one: the version notice is about a mismatch, so the
	// stand-in has to be one version ahead of the pin.
	writeFileSync(join(install, 'package.json'), JSON.stringify({ name: 'gentle-pi', version: '4.8.1' }));

	const { code, output } = captureOutput(() => report({ install, backups: join(root, 'backups') }, [shellSpec]));

	// Visible before anyone tries to apply, which is the whole point of check: the build
	// is not the pinned one, the anchors are intact, so it is patchable and untested.
	assert.match(output, /gentle-pi installed: 4\.8\.1/);
	assert.match(output, new RegExp('patch pinned to ' + GENTLE_PI_VERSION));
	assert.match(output, /not the build this patch was written against/);
	assert.match(output, /extensions\/gentle-shell\.ts: clean \(anchors intact: \d+ checked; md5 [0-9a-f]{32} is not the pinned [0-9a-f]{32}/);
	assert.equal(code, 0, 'check reports, it does not fail the shell');
});

test('a change outside the anchors does not block the patch', () => {
	// A newer gentle-pi with a new comment at the end of the file: our anchors are
	// untouched, so the patch applies. The md5 of the file is not the gate.
	const root = mkdtempSync(join(tmpdir(), 'loon-drift-harmless-'));
	const install = join(root, 'gentle-pi');
	const backups = join(root, 'backups');
	mkdirSync(join(install, 'extensions'), { recursive: true });
	writeFileSync(join(install, 'package.json'), JSON.stringify({ name: 'gentle-pi', version: '4.8.1' }));
	const pristine = shellStand();
	const edited = pristine + '\n// a comment a newer gentle-pi added\n';
	const path = join(install, 'extensions', 'gentle-shell.ts');
	writeFileSync(path, edited);

	const spec: TargetSpec = { ...shellSpec, md5: md5(pristine) };
	const { code, output } = captureOutput(() => apply({ install, backups }, [spec]));

	assert.equal(code, 0, 'a change that misses every anchor must not block the patch');
	assert.match(readFileSync(path, 'utf8'), /LOON banner patch/, 'the file was not patched');
	assert.equal(readFileSync(path, 'utf8').endsWith('// a comment a newer gentle-pi added\n'), true, 'the patch dropped the new tail');
	assert.match(output, /gentle-pi 4\.8\.1: \d+ anchors intact, version not tested/);
});

test('an anchor that occurs twice is refused as ambiguous', () => {
	const root = mkdtempSync(join(tmpdir(), 'loon-drift-twice-'));
	const install = join(root, 'gentle-pi');
	const backups = join(root, 'backups');
	mkdirSync(join(install, 'extensions'), { recursive: true });
	const pristine = shellStand();
	const doubled = pristine + '\n' + ANCHORS.shellInit + '\n';
	const path = join(install, 'extensions', 'gentle-shell.ts');
	writeFileSync(path, doubled);

	const spec: TargetSpec = { ...shellSpec, md5: md5(pristine) };
	const { code, output } = captureOutput(() => apply({ install, backups }, [spec]));

	assert.equal(code, 2, 'an ambiguous anchor must be refused');
	assert.equal(readFileSync(path, 'utf8'), doubled, 'a refused apply rewrote the target');
	assert.ok(!existsSync(backups) || readdirSync(backups).length === 0, 'a refused apply wrote a backup');
	assert.match(output, /occurs 2 time\(s\), expected 1/, 'the refusal does not report the ambiguity');
	assert.ok(output.includes('extensions/gentle-shell.ts'), 'the refusal does not name the target');
});

test('revert restores the file that was there before the patch, not a pinned copy', () => {
	const root = mkdtempSync(join(tmpdir(), 'loon-revert-drifted-'));
	const install = join(root, 'gentle-pi');
	const backups = join(root, 'backups');
	mkdirSync(join(install, 'extensions'), { recursive: true });
	const pristine = shellStand();
	const edited = pristine + '\n// a comment a newer gentle-pi added\n';
	const path = join(install, 'extensions', 'gentle-shell.ts');
	writeFileSync(path, edited);

	const spec: TargetSpec = { ...shellSpec, md5: md5(pristine) };
	const applied = captureOutput(() => apply({ install, backups }, [spec]));
	assert.equal(applied.code, 0, 'the harmless change was refused, so there is nothing to revert');

	const reverted = captureOutput(() => revert({ install, backups }, [spec]));
	assert.equal(reverted.code, 0, 'revert refused its own patch');
	assert.equal(readFileSync(path, 'utf8'), edited, 'revert restored a different file than the one it patched');
});

test('the patched result is verified by its substitutions, not by the marker', () => {
	// lib/visual-customize-view.ts replaces code that never mentions the marker; the
	// promise is that each substitution landed once, whatever the replacement says.
	const text = ['// head', 'REPLACE ME', '// tail', ''].join('\n');
	const spec: TargetSpec = {
		file: 'lib/example.ts',
		md5: md5(text),
		edits: [{ anchor: 'REPLACE ME', replacement: 'replaced once' }],
	};
	const result = patchText(text, spec);
	assert.ok(result.ok);
	assert.equal(verifyPatched((result as { text: string }).text, spec), undefined);
	assert.match(
		verifyPatched('// head\nreplaced once replaced once\n// tail', spec) ?? '',
		/landed 2 time/,
		'a doubled replacement must be caught',
	);
});

test('a refusal never blames a healthy anchor, and the notice counts them', () => {
	const root = mkdtempSync(join(tmpdir(), 'loon-message-'));
	const install = join(root, 'gentle-pi');
	const backups = join(root, 'backups');
	mkdirSync(join(install, 'extensions'), { recursive: true });
	writeFileSync(join(install, 'package.json'), JSON.stringify({ name: 'gentle-pi', version: '4.8.1' }));

	// A drifted target: one anchor moved, nothing else.
	const pristine = shellStand();
	const moved = ANCHORS.shellSource.slice(0, 20) + 'X' + ANCHORS.shellSource.slice(21);
	const drifted = pristine.replace(ANCHORS.shellSource, moved);
	const path = join(install, 'extensions', 'gentle-shell.ts');
	writeFileSync(path, drifted);

	const refused = captureOutput(() => apply({ install, backups }, [{ ...shellSpec, md5: md5(pristine) }]));
	assert.equal(refused.code, 2);
	assert.ok(
		!refused.output.includes('every anchor still occurs once'),
		'a refusal still claims the anchors are healthy while refusing for them',
	);
	assert.match(refused.output, /occurs 0 time\(s\), expected 1/);

	// And a healthy build of another version is patched, with the count of what was checked.
	writeFileSync(path, pristine + '\n// a newer gentle-pi wrote this\n');
	const applied = captureOutput(() => apply({ install, backups }, [{ ...shellSpec, md5: md5(pristine) }]));
	assert.equal(applied.code, 0, 'a healthy anchor set must not be refused');
	assert.match(
		applied.output,
		new RegExp('gentle-pi 4\\.8\\.1: ' + shellSpec.edits.length + ' anchors intact, version not tested'),
		'the notice does not say how many anchors were checked',
	);
});

test('the four patch states, end to end on a copy of the package', async () => {
	const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = await import('node:fs');
	const { join } = await import('node:path');
	const { tmpdir } = await import('node:os');

	const root = mkdtempSync(join(tmpdir(), 'loon-patch-e2e-'));
	const install = join(root, 'gentle-pi');
	const backups = join(root, 'backups');
	mkdirSync(join(install, 'extensions'), { recursive: true });
	const shellPath = join(install, 'extensions', 'gentle-shell.ts');
	const bannerPath = join(install, 'extensions', 'startup-banner.ts');
	const shellText = shellStand();
	const bannerText = bannerStand();
	writeFileSync(shellPath, shellText);
	writeFileSync(bannerPath, bannerText);

	// The stand-ins are not the 4.9.0 build, so the run uses targets pinned to them;
	// everything else - anchors, backup, jiti gate, atomic write - is the real path.
	const shellV2 = patchText(shellText, shellSpec);
	assert.ok(shellV2.ok);
	const bannerTarget = TARGETS.find((target) => target.file === 'extensions/startup-banner.ts')!;
	const bannerV2 = patchText(bannerText, bannerTarget);
	assert.ok(bannerV2.ok);
	const v1Text = '// LOON banner patch v1\nexport default async function stand() { }\n';
	const standTargets: TargetSpec[] = [
		{
			...shellSpec,
			md5: md5(shellText),
			md5Patched: md5((shellV2 as { text: string }).text),
			md5PatchedV1: [md5(v1Text)],
			v2Marker: 'Banner color: wallpaper',
		},
		{ ...bannerTarget, md5: md5(bannerText), md5Patched: md5((bannerV2 as { text: string }).text) },
	];
	const paths = { install, backups };

	// clean -> patched
	assert.equal(classify(readFileSync(shellPath, 'utf8'), standTargets[0]!), 'clean');
	assert.equal(apply(paths, standTargets), 0);
	assert.equal(classify(readFileSync(shellPath, 'utf8'), standTargets[0]!), 'patched');
	assert.equal(classify(readFileSync(bannerPath, 'utf8'), standTargets[1]!), 'patched');
	assert.ok(readFileSync(shellPath, 'utf8').includes('Banner color: wallpaper'));

	// idempotent
	assert.equal(apply(paths, standTargets), 0);
	assert.match(readFileSync(shellPath, 'utf8'), /Banner color: wallpaper/);

	// patched-v1 -> patched, over the recorded pristine backup
	writeFileSync(shellPath, v1Text);
	assert.equal(classify(readFileSync(shellPath, 'utf8'), standTargets[0]!), 'patched-v1');
	assert.equal(apply(paths, standTargets), 0, 'the upgrade from v1 must succeed');
	assert.equal(classify(readFileSync(shellPath, 'utf8'), standTargets[0]!), 'patched');
	assert.ok(readFileSync(shellPath, 'utf8').includes('Banner color: wallpaper'));

	// a build whose anchors moved is refused and left alone; the digest is not the gate
	const moved = ANCHORS.shellSource.slice(0, 20) + 'X' + ANCHORS.shellSource.slice(21);
	const altered = shellText.replace(ANCHORS.shellSource, moved);
	writeFileSync(shellPath, altered);
	assert.equal(apply(paths, standTargets), 2);
	assert.equal(readFileSync(shellPath, 'utf8'), altered, 'a refused apply modified the file');

	// the installed file is not the one this patch wrote any more, so revert refuses
	// instead of destroying whatever replaced it
	assert.equal(revert(paths, standTargets), 2);
	assert.equal(readFileSync(shellPath, 'utf8'), altered, 'a refused revert overwrote the file');

	// give our own output back and the restore goes through, to the bytes that were there
	writeFileSync(shellPath, (shellV2 as { text: string }).text);
	assert.equal(revert(paths, standTargets), 0);
	assert.equal(readFileSync(shellPath, 'utf8'), shellText);
	assert.equal(readFileSync(bannerPath, 'utf8'), bannerText);
});

test('patched-v1 without a verified pristine backup refuses instead of nesting anchors', async () => {
	const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = await import('node:fs');
	const { join } = await import('node:path');
	const { tmpdir } = await import('node:os');

	const root = mkdtempSync(join(tmpdir(), 'loon-patch-nov1-'));
	const install = join(root, 'gentle-pi');
	mkdirSync(join(install, 'extensions'), { recursive: true });
	const v1 = '// LOON banner patch v1\nexport default function stand() { }\n';
	writeFileSync(join(install, 'extensions', 'gentle-shell.ts'), v1);
	const bannerText = bannerStand();
	writeFileSync(join(install, 'extensions', 'startup-banner.ts'), bannerText);

	const bannerTarget = TARGETS.find((target) => target.file === 'extensions/startup-banner.ts')!;
	const bannerV2 = patchText(bannerText, bannerTarget);
	assert.ok(bannerV2.ok);
	const standTargets: TargetSpec[] = [
		{ ...shellSpec, md5: md5(shellStand()), v2Marker: 'Banner color: wallpaper' },
		{ ...bannerTarget, md5: md5(bannerText), md5Patched: md5((bannerV2 as { text: string }).text) },
	];
	assert.equal(apply({ install, backups: join(root, 'backups') }, standTargets), 2);
	assert.equal(readFileSync(join(install, 'extensions', 'gentle-shell.ts'), 'utf8'), v1, 'the file was touched');
});

/* Revert resolves the pristine snapshot per file, so backups may be split. */

const viewSpec = TARGETS.find((target) => target.file === 'lib/visual-customize-view.ts')!;

function viewStand(): string {
	return ['export class View {', ANCHORS.viewLabelType, '}', '', 'export const pick = (start: number) => {', ANCHORS.viewLabelCall, '};', ''].join('\n');
}

function threeTargets(): TargetSpec[] {
	const shellText = shellStand();
	const bannerText = bannerStand();
	const viewText = viewStand();
	const shellV2 = patchText(shellText, shellSpec);
	const bannerV2 = patchText(bannerText, TARGETS.find((target) => target.file === 'extensions/startup-banner.ts')!);
	const viewV2 = patchText(viewText, viewSpec);
	assert.ok(shellV2.ok && bannerV2.ok && viewV2.ok);
	return [
		{
			...shellSpec,
			md5: md5(shellText),
			md5Patched: md5((shellV2 as { text: string }).text),
			v2Marker: 'Banner color: wallpaper',
		},
		{ ...TARGETS.find((target) => target.file === 'extensions/startup-banner.ts')!, md5: md5(bannerText), md5Patched: md5((bannerV2 as { text: string }).text) },
		{ ...viewSpec, md5: md5(viewText), md5Patched: md5((viewV2 as { text: string }).text) },
	];
}

function plantBackup(backups: string, stamp: string, files: Record<string, string>): void {
	for (const [file, text] of Object.entries(files)) {
		const path = join(backups, stamp, file);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text);
	}
	// Every backup this tool writes carries the manifest that records its bytes.
	const recorded = Object.entries(files).map(([file, text]) => ({ file, md5: md5(text) }));
	writeFileSync(
		join(backups, stamp, 'manifest.json'),
		JSON.stringify({ version: '4.7.0', at: '2026-01-01T00:00:00.000Z', files: recorded }),
	);
}

test('revert restores every target from snapshots split across backups', async () => {
	const { mkdtempSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');

	const root = mkdtempSync(join(tmpdir(), 'loon-revert-split-'));
	const install = join(root, 'gentle-pi');
	const backups = join(root, 'backups');
	mkdirSync(join(install, 'extensions'), { recursive: true });
	mkdirSync(join(install, 'lib'), { recursive: true });
	const targets = threeTargets();
	const pristine = {
		'extensions/gentle-shell.ts': shellStand(),
		'extensions/startup-banner.ts': bannerStand(),
		'lib/visual-customize-view.ts': viewStand(),
	};
	// The installation is patched; the snapshots live in two different backups.
	for (const spec of targets) {
		const patched = patchText(pristine[spec.file as keyof typeof pristine]!, spec);
		assert.ok(patched.ok);
		writeFileSync(join(install, spec.file), (patched as { text: string }).text);
	}
	plantBackup(backups, 'gentle-pi-banner-patch-20260101000001', {
		'extensions/gentle-shell.ts': pristine['extensions/gentle-shell.ts'],
	});
	plantBackup(backups, 'gentle-pi-banner-patch-20260101000002', {
		'extensions/startup-banner.ts': pristine['extensions/startup-banner.ts'],
		'lib/visual-customize-view.ts': pristine['lib/visual-customize-view.ts'],
	});

	assert.equal(revert({ install, backups }, targets), 0);
	for (const spec of targets) {
		assert.equal(readFileSync(join(install, spec.file), 'utf8'), pristine[spec.file as keyof typeof pristine], spec.file + ' was not restored');
	}
});

test('a backup that does not match its own record is not a restore source', () => {
	const root = mkdtempSync(join(tmpdir(), 'loon-revert-tampered-'));
	const install = join(root, 'gentle-pi');
	const backups = join(root, 'backups');
	mkdirSync(join(install, 'extensions'), { recursive: true });
	const pristine = shellStand();
	const patched = patchText(pristine, shellSpec);
	assert.ok(patched.ok);
	const path = join(install, 'extensions', 'gentle-shell.ts');
	writeFileSync(path, (patched as { text: string }).text);

	const stamp = 'gentle-pi-banner-patch-20260101000009'; // manifest says pristine, file does not
	plantBackup(backups, stamp, { 'extensions/gentle-shell.ts': '// tampered\n' });
	writeFileSync(
		join(backups, stamp, 'manifest.json'),
		JSON.stringify({ files: [{ file: 'extensions/gentle-shell.ts', md5: md5(pristine) }] }),
	);

	const before = readFileSync(path, 'utf8');
	const { code, output } = captureOutput(() => revert({ install, backups }, [shellSpec]));
	assert.equal(code, 2, 'a tampered backup must not be restored');
	assert.equal(readFileSync(path, 'utf8'), before, 'the installed file was overwritten from a tampered backup');
	assert.ok(output.includes('extensions/gentle-shell.ts'), 'the refusal does not name the target');
});

test('a missing snapshot names the file and copies nothing at all', async () => {
	const { mkdtempSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');

	const root = mkdtempSync(join(tmpdir(), 'loon-revert-missing-'));
	const install = join(root, 'gentle-pi');
	const backups = join(root, 'backups');
	mkdirSync(join(install, 'extensions'), { recursive: true });
	mkdirSync(join(install, 'lib'), { recursive: true });
	const targets = threeTargets();
	const pristine = {
		'extensions/gentle-shell.ts': shellStand(),
		'extensions/startup-banner.ts': bannerStand(),
		'lib/visual-customize-view.ts': viewStand(),
	};
	const patchedText: Record<string, string> = {};
	for (const spec of targets) {
		const patched = patchText(pristine[spec.file as keyof typeof pristine]!, spec);
		assert.ok(patched.ok);
		patchedText[spec.file] = (patched as { text: string }).text;
		writeFileSync(join(install, spec.file), patchedText[spec.file]!);
	}
	// Only the first two have a snapshot: the view's is missing everywhere.
	plantBackup(backups, 'gentle-pi-banner-patch-20260101000001', {
		'extensions/gentle-shell.ts': pristine['extensions/gentle-shell.ts'],
		'extensions/startup-banner.ts': pristine['extensions/startup-banner.ts'],
	});

	assert.equal(revert({ install, backups }, targets), 2);
	for (const spec of targets) {
		assert.equal(
			readFileSync(join(install, spec.file), 'utf8'),
			patchedText[spec.file],
			spec.file + ' was touched even though the restore could not complete',
		);
	}
	const plan = planRestore({ install, backups }, targets);
	assert.equal(plan.ok, false);
	if (!plan.ok) {
		// The gap is named, and so is what a restore would have accepted as ours.
		assert.deepEqual(plan.missing.map((item) => item.file), ['lib/visual-customize-view.ts']);
		assert.ok(plan.missing[0]!.expects.includes(targets[2]!.md5Patched!), 'the plan does not name our own output');
	}
});

/* The header bar's brand, and what a theme LOON generated does to it. */

const shellBarTarget = TARGETS.find((target) => target.file === 'lib/shell-bar.ts')!;

// The anchors in the order the real file has them, so the fixture patches into
// something that still reads like the function it stands in for.
const shellBarFixture = [
	'// head',
	ANCHORS.shellBarMarginImport,
	'function buildSegments(): string[] {',
	'\treturn [',
	ANCHORS.shellBarMinimal,
	'\t\tlocation,',
	'\t];',
	'}',
	'',
	ANCHORS.shellBarBrand,
	'',
	// The identity row leads with the rose too, and takes the same decision.
	ANCHORS.shellBarIdentity,
	'',
	ANCHORS.shellBarStages,
	'\tconst withProfile = model.profile ? `${withEffort} ${theme.fg(ROLE.LABEL, "·")} ${theme.fg(ROLE.MODEL, sanitizeStatus(model.profile))}` : withEffort;',
	ANCHORS.shellBarStagesTail,
	'}',
	'',
	ANCHORS.shellBarCallsite,
	ANCHORS.shellBarFallback,
	ANCHORS.shellBarUsage,
	'',
	ANCHORS.shellBarMarginRow,
	'',
	ANCHORS.shellBarMarginPadding,
	'',
	ANCHORS.shellBarMarginRule,
	'// tail',
].join('\n');

interface FakeTheme {
	name?: string;
	fg: (role: string, text: string) => string;
	bold: (text: string) => string;
}

const fakeTheme = (name?: string): FakeTheme => ({
	...(name === undefined ? {} : { name }),
	fg: (_role, text) => text,
	bold: (text) => text,
});

/**
 * Load the functions the patch emits, with the module around them stubbed, so the
 * test exercises the bytes that would be written rather than a copy of them.
 */
async function loadEmittedShellBar(): Promise<{
	loonThemeActive: (theme: FakeTheme) => boolean;
	barBrandSegments: (theme: FakeTheme, text: string, options?: { bold?: boolean; hidden?: boolean }) => string[];
	headerLeftStages: (model: { modelId: string; effort?: string; profile?: string }, theme: FakeTheme, showModelDetails: boolean, presentation?: { density?: string }) => string[][];
	usageSegmentText: (windows: Array<{ text?: string }>, theme: FakeTheme, stage: string, hint?: string) => string | undefined;
}> {
	const patched = patchText(shellBarFixture, shellBarTarget);
	assert.ok(patched.ok, 'the shell-bar fixture did not patch');
	const loon = /function loonThemeActive[\s\S]*?\n}/.exec(patched.text);
	const helper = /function barBrandSegments[\s\S]*?\n}/.exec(patched.text);
	const stages = /function headerLeftStages[\s\S]*?\n}/.exec(patched.text);
	const usage = /function usageSegmentText[\s\S]*?\n}/.exec(patched.text);
	assert.ok(loon, 'the emitted theme test is missing');
	assert.ok(helper, 'the emitted helper is missing');
	assert.ok(stages, 'the emitted header stages are missing');
	assert.ok(usage, 'the emitted usage segment is missing');

	const dir = mkdtempSync(join(tmpdir(), 'loon-shell-bar-'));
	const path = join(dir, 'shell-bar-probe.mts');
	writeFileSync(path, [
		'const ROLE = { BRAND: "brand", LABEL: "label", MODEL: "model", SEPARATOR: "separator" };',
		'const HEADER_BRAND = "✿ Gentle Shell";',
		'const USAGE_LABEL_ROLE = "label";',
		'const USAGE_HINT_ROLE = "dim";',
		'const locationSegment = () => "~/proj";',
		'const executionSegment = (id: string, effort?: string) => effort === undefined ? id : id + " " + effort;',
		'const sanitizeStatus = (text: string) => text;',
		'const usageWindowText = (window: { text?: string }) => window.text ?? "";',
		loon[0],
		helper[0],
		stages[0],
		usage[0],
		'export { loonThemeActive, barBrandSegments, headerLeftStages, usageSegmentText };',
	].join('\n'));
	// The probe is a scratch file, not evidence: it must not outlive the test.
	try {
		return (await import(pathToFileURL(path).href)) as never;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('a stock theme keeps the brand, and its header stages, exactly as before', async () => {
	const { barBrandSegments, headerLeftStages } = await loadEmittedShellBar();
	const theme = fakeTheme('Gentle');
	const model = { modelId: 'gpt-5', effort: 'high', profile: 'reviewer' };

	assert.deepEqual(barBrandSegments(theme, '✿ Gentle Shell', { bold: true }), ['✿ Gentle Shell']);
	// 4.7.0 added a stage between location and model-only: the brand with the effort
	// and no location. The patch maps it like every other stage.
	assert.deepEqual(headerLeftStages(model, theme, true), [
		['✿ Gentle Shell', '~/proj', 'gpt-5 high · reviewer'],
		['✿ Gentle Shell', '~/proj', 'gpt-5 high'],
		['✿ Gentle Shell', '~/proj', 'gpt-5'],
		['✿ Gentle Shell', 'gpt-5 high'],
		['✿ Gentle Shell', 'gpt-5'],
		['✿ Gentle Shell'],
	]);
	assert.deepEqual(headerLeftStages(model, theme, false), [['✿ Gentle Shell', '~/proj'], ['✿ Gentle Shell']]);
});

test('minimal density drops the brand exactly where the old slice did', async () => {
	const { headerLeftStages } = await loadEmittedShellBar();
	const theme = fakeTheme('Gentle');
	const model = { modelId: 'gpt-5', effort: 'high', profile: 'reviewer' };
	// Both the stages and the trailing brand-alone stage must match the slice the
	// call site used to do, empty last stage included: the fallback cascade counts
	// stages, so a shorter list would render a different row at narrow widths.
	const sliced = headerLeftStages(model, theme, true).map((stage) => stage.slice(1));
	assert.deepEqual(headerLeftStages(model, theme, true, { density: 'minimal' }), sliced);
	assert.deepEqual(headerLeftStages(model, theme, false, { density: 'minimal' }), [['~/proj'], []]);
});

test('a theme LOON generated hides the brand without leaving an empty stage', async () => {
	const { barBrandSegments, headerLeftStages } = await loadEmittedShellBar();
	const theme = fakeTheme('Wallpaper (LOON)');
	const model = { modelId: 'gpt-5', effort: 'high', profile: 'reviewer' };

	assert.deepEqual(barBrandSegments(theme, '✿ Gentle Shell', { bold: true }), []);
	const stages = headerLeftStages(model, theme, true);
	assert.deepEqual(stages, [
		['~/proj', 'gpt-5 high · reviewer'],
		['~/proj', 'gpt-5 high'],
		['~/proj', 'gpt-5'],
		['gpt-5 high'],
		['gpt-5'],
	]);
	for (const stage of stages) {
		assert.ok(stage.length > 0, 'a stage is empty');
		assert.ok(
			stage.every((segment) => segment.length > 0),
			'a segment is empty, which would paint a stray separator',
		);
	}
	assert.deepEqual(headerLeftStages(model, theme, false), [['~/proj']], 'the narrowest header must not be blank');
	// Minimal density has nothing left to hide, and must not slice a real segment.
	assert.deepEqual(headerLeftStages(model, theme, true, { density: 'minimal' }), stages);
});

test('a theme with no name fails open instead of hiding the brand', async () => {
	const { barBrandSegments, headerLeftStages } = await loadEmittedShellBar();
	for (const name of [undefined, '']) {
		const theme = fakeTheme(name);
		assert.deepEqual(barBrandSegments(theme, '✿ Gentle Shell', { bold: true }), ['✿ Gentle Shell']);
		assert.equal(headerLeftStages({ modelId: 'gpt-5' }, theme, true).length, 5);
	}
});

test('the LOON theme test lives in one helper, not copied per decision', () => {
	const patched = patchText(shellBarFixture, shellBarTarget);
	assert.ok(patched.ok);
	const text = patched.text;
	assert.equal(text.split('function loonThemeActive').length - 1, 1, 'the theme test is defined more than once');
	assert.equal(text.split('endsWith(" (LOON)")').length - 1, 1, 'the suffix is compared more than once');
	assert.ok(text.includes('if (options.hidden || loonThemeActive(theme)) return [];'), 'the brand does not use the helper');
	assert.ok(text.includes('const loon = loonThemeActive(theme);'), 'the usage segment does not use the helper');
});

test('a stock theme keeps the usage hint, and its standing affordance with no data', async () => {
	const { usageSegmentText } = await loadEmittedShellBar();
	const theme = fakeTheme('Gentle');
	// No provider data: the segment still reads as a clickable affordance, as today.
	assert.equal(usageSegmentText([], theme, 'full', 'alt+u'), 'usage · alt+u');
	assert.equal(usageSegmentText([{ text: '5h 40%' }], theme, 'full', 'alt+u'), 'usage 5h 40% · alt+u');
});

test('a LOON theme silences the shortcut and never leaves an orphan usage', async () => {
	const { usageSegmentText } = await loadEmittedShellBar();
	const theme = fakeTheme('Wallpaper (LOON)');
	assert.equal(usageSegmentText([], theme, 'full', 'alt+u'), undefined, 'an orphan usage segment survived');
	assert.equal(usageSegmentText([{ text: '' }], theme, 'full', 'alt+u'), undefined, 'an empty body left a bare usage');
	// Data keeps the gauges; only the reminder goes.
	assert.equal(usageSegmentText([{ text: '5h 40%' }], theme, 'full', 'alt+u'), 'usage 5h 40%');
	assert.equal(usageSegmentText([{ text: '5h 40%' }], theme, 'primary', 'alt+u'), 'usage 5h 40%');
});

test('a theme with no name keeps the usage hint too', async () => {
	const { usageSegmentText } = await loadEmittedShellBar();
	assert.equal(usageSegmentText([], fakeTheme(undefined), 'full', 'alt+u'), 'usage · alt+u');
	assert.equal(usageSegmentText([], fakeTheme(''), 'full', 'alt+u'), 'usage · alt+u');
});
