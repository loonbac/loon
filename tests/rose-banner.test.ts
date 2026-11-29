import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleWidth } from '@earendil-works/pi-tui';
import { ROSE_LINES, renderRoseBanner } from '../extensions/lib/rose-banner.ts';
import type { Palette } from '../extensions/lib/palette.ts';

const paint = (prefix: string) => (text: string) => `[${prefix}:${text}]`;

function palette(): Palette {
	return {
		frame: paint('frame'),
		divider: paint('divider'),
		heading: paint('heading'),
		logo: paint('logo'),
		tagline: paint('tagline'),
		body: paint('body'),
		subtle: paint('subtle'),
	};
}

const input = { version: '1.2.3', model: 'openai-codex/gpt-5.5', cwd: '/work/loon' };

test('the rose is painted by LOON and carries the identity line', () => {
	const rows = renderRoseBanner({ ...input, width: 80, palette: palette() });
	assert.equal(rows.length, ROSE_LINES.length + 2);
	for (let index = 0; index < ROSE_LINES.length; index++) {
		assert.ok(rows[index]!.startsWith('[logo:'), 'rose row ' + index + ' did not use the accent painter');
		assert.ok(rows[index]!.includes(ROSE_LINES[index]!.trim()), 'rose row ' + index + ' lost its art');
	}
	assert.equal(rows[ROSE_LINES.length], '');
	assert.ok(rows.at(-1)!.startsWith('[tagline:'), 'the identity line is not painted');
	assert.ok(rows.at(-1)!.includes('Pi v1.2.3'));
});

test('a narrow banner clips instead of wrapping the art', () => {
	const rows = renderRoseBanner({ ...input, width: 12, palette: palette() });
	assert.ok(rows.length > 0);
	for (const row of rows) {
		// The fake painter adds literal brackets; subtract them before measuring columns.
		const painted = row.replace(/^\[(logo|tagline):/, '').replace(/\]$/, '');
		assert.ok(visibleWidth(painted) <= 12, 'a row overflowed the width: ' + JSON.stringify(painted));
	}
});

test('a zero-width banner paints nothing', () => {
	assert.deepEqual(renderRoseBanner({ ...input, width: 0, palette: palette() }), []);
});
