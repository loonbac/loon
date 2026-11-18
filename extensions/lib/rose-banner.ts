/**
 * The rose banner, owned by LOON so `source: "rose"` paints at the moment the
 * setting changes. gentle-pi's startup banner only installs on `session_start`;
 * waiting for it was what made the chosen rose appear to do nothing.
 *
 * The artwork is the same rose gentle-pi draws. It has no configuration of its
 * own: the colour comes from the same accent gentle-pi's `banner.json` carries,
 * resolved through LOON's palette, so every theme recolours it.
 */
import { truncateToWidth } from '@earendil-works/pi-tui';
import { center } from './layout.ts';
import type { Palette } from './palette.ts';

/** The same 17 rows gentle-pi's startup banner paints. */
export const ROSE_LINES = [
	'             ⣠⣾⣷⣶⣦⣤⣤⣄⣠⣄⣀  ⢀⣀⣀',
	'          ⢀⣴⣿⣿⠿⣋⣭⣭⣯⣭⣍⣭⣿⣟⠛⠛⠿⣿⣷⣄',
	'      ⢀⣴⣾⡟⢻⣿⡟⠁⣼⣿⠏⣵⢻⣿⣻⣿⣿⢿⡻⣿⣿⣶⡌⢿⣿⣷⣦⣤⡄',
	'   ⣤⣶⣾⣿⣿⠏ ⠈⢿⣄ ⢹⣏⠠⠟⣾⣿⣿⣿⣿⣿⠷⣏⣼⠟⢡⣿⡟⠋⢻⣿⣿⡄',
	'   ⠈⣿⣿⣿⣿⡆   ⣽⢧⡘⠈⠳⣦⣍⠛⠛⢦⣉⣴⣛⣫⣭⣴⡟⠋  ⣾⣿⣿⡿',
	'   ⢀⠹⣿⣿⣿⣷⣤⡄ ⠋ ⠙⢆ ⣠⠴⠟⠛⣛⣛⣛⠟⠋⠁⠺⡇ ⣀⣴⣿⣿⡟⠁',
	'   ⠈⣀⠈⠛⠷⠿⣿⣿⣷⣤⣀ ⢠⠋   ⠈⠉⠉    ⣠⣴⣥⠾⠛⠉⣰⣿⣷',
	'          ⠹⣯⣝⠛⠛⠷⢶⣤⣤⣀   ⢀⡠⠖⠋⠉⢉⣀⣀⣴⣾⣿⠿⠟⠃',
	'             ⠘⠻⢿⣦⣄⡀  ⠉⠛⢦⠠⢊⠤⠴⢒⣛⣛⣩⣽⡿⠟⠁',
	'        ⠶⢶⣤⣄⡀⠨⠭⠽⠟⣓⢦⣀⠈⢇⡥⠖⠛⠋⠉⠉',
	'           ⠈⢷ ⠐⠂⢤⣽⣄ ⠰⡎⠙⠳⣄⡀ ⠈⢣⠘⢦⠋',
	'            ⠈⢳⣀⡒⠉⠉⣉⠙⡲⣽⣄ ⣏⠳⡄ ⠘⡇ ⡾⠁',
	'              ⠛⠻⢦⣄⣉⡁⣀⣀⣈⣙⣺⣌⡇⢠⢀⡇⡾',
	'                   ⠈⠉    ⠈⠳⡄⣸⢱⠇',
	'                           ⡷⠡⡯⢖⠉',
	'                        ⢀⡴⢪⠔⣉⠔⠋',
	'                           ⠐⠈',
] as const;

export interface RoseBannerInput {
	width: number;
	version: string;
	model: string;
	cwd: string;
	palette: Palette;
}

/** Render the rose and one quiet identity line. Pure, so a golden test can pin it. */
export function renderRoseBanner(input: RoseBannerInput): string[] {
	const { width, palette } = input;
	if (width <= 0) return [];
	const fit = (text: string) => truncateToWidth(text, width, '');
	const rows = ROSE_LINES.map((line) => palette.logo(fit(center(line, width))));
	const label = fit(center(`Pi v${input.version} · ${input.model} · ${input.cwd}`, width));
	rows.push('', palette.tagline(label));
	return rows;
}
