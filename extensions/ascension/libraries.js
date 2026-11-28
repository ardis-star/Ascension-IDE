/*---------------------------------------------------------------------------------------------
 *  ASCENSION IDE
 *  Library discovery for the package libraries that ship with the Foundation editions.
 *
 *  Nothing in this file is a catalog: every entry is read from the source tree of the
 *  installed toolchain (both compilers keep their clone in `<toolchain>/source`), from the
 *  module headers and from the declarations the modules actually export. Editions that are
 *  not installed, or that cannot carry package libraries (Core), are reported as such.
 *
 *  Based on Code - OSS (https://github.com/microsoft/vscode), Copyright (c) Microsoft
 *  Corporation, licensed under the MIT License. See LICENSE.txt in the Code - OSS root.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const fs = require('fs');
const path = require('path');

const toolchains = require('./toolchains');
const { readTextFile } = require('./util');

/** Directory names that hold package libraries in the ASCENSION toolchains. */
const LIBRARY_DIRECTORIES = new Set(['lib', 'libs', 'library', 'libraries', 'stdlib', 'std', 'packages', 'modules']);

/** Directories that never contain installable libraries. */
const SKIPPED_DIRECTORIES = new Set([
	'.git', '.github', '.vscode', 'node_modules', 'target', 'build', 'dist', 'out',
	'tests', 'test', 'examples', 'example', 'benches', 'benchmarks', 'scripts'
]);

const MAX_DEPTH = 6;
const MAX_FUNCTIONS = 400;
const GROUP_THRESHOLD = 30;
const MAX_GROUPS = 16;
const MAX_SEARCH_TEXT = 4000;

const FOUNDATION_EDITIONS = toolchains.EDITIONS.filter(edition => edition.edition === 'foundation');
const CORE_EDITIONS = toolchains.EDITIONS.filter(edition => edition.edition === 'core');

/* ------------------------------------------------------------------ file system helpers */

function isModuleFile(file) {
	const extension = path.extname(file).toLowerCase();
	return extension === '.pa' || extension === '.ma';
}

/**
 * One pass over a toolchain source tree: every module file plus the directories that carry
 * them (`lib/make`, `rust/src/stdlib`, or whatever a future checkout names them). A directory
 * qualifies by name and by actually holding module files beneath it, so a layout we have not
 * seen before is still discovered, without walking the tree once per candidate.
 */
function scanSource(sourceDirectory) {
	const candidates = [];
	const files = [];
	const visit = (directory, depth) => {
		if (depth > MAX_DEPTH) {
			return;
		}
		let entries;
		try {
			entries = fs.readdirSync(directory, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const child = path.join(directory, entry.name);
			if (entry.isDirectory()) {
				if (SKIPPED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) {
					continue;
				}
				if (LIBRARY_DIRECTORIES.has(entry.name.toLowerCase())) {
					candidates.push(child);
				}
				visit(child, depth + 1);
			} else if (entry.isFile() && isModuleFile(entry.name)) {
				files.push(child);
			}
		}
	};
	visit(sourceDirectory, 0);

	const roots = candidates.filter(root => files.some(file => file.startsWith(root + path.sep)));
	const libraryFiles = roots.length
		? files.filter(file => roots.some(root => file.startsWith(root + path.sep)))
		: [];
	return { roots, files: libraryFiles.sort() };
}

/* -------------------------------------------------------------------------- parsing */

/** `unit std.math` (+A) and `module make.math` (-A). */
function moduleName(text) {
	const match = /^[ \t]*(?:unit|module)[ \t]+([A-Za-z_][\w.]*)/m.exec(text);
	return match ? match[1] : undefined;
}

function isSeparator(text) {
	return /^[=\-~_*#\s]*$/.test(text);
}

/** Splits the header comment of a module into a headline, a description and a sample. */
function parseHeader(text, marker) {
	const body = [];
	let sample = [];
	for (const raw of text.split(/\r?\n/)) {
		const trimmed = raw.trim();
		if (trimmed.length === 0) {
			continue;
		}
		if (trimmed.startsWith(marker)) {
			const line = trimmed.slice(marker.length);
			if (/^\s{2,}\S/.test(line)) {
				sample.push(line.replace(/^ {1,4}/, ''));
			} else if (sample.length) {
				sample.push('');
			} else {
				body.push(line.trim());
			}
			continue;
		}
		if (/^(?:unit|module)\s/.test(trimmed) || trimmed.startsWith('import ')) {
			continue;
		}
		break; // first real statement ends the header
	}

	while (sample.length && sample[sample.length - 1].trim().length === 0) {
		sample.pop();
	}
	const indent = sample.reduce((min, line) => line.trim().length ? Math.min(min, line.length - line.trimStart().length) : min, Number.MAX_SAFE_INTEGER);
	const code = sample.map(line => line.slice(Math.min(indent, line.length - line.trimStart().length))).join('\n').trim();
	const example = code && /\b(import|block|make\.|std\.|\.\w+\()/.test(code) ? code : undefined;

	let headline;
	const paragraph = [];
	for (const line of body) {
		if (isSeparator(line)) {
			continue;
		}
		if (/^[-+]A\s+Foundation\s*::/.test(line) || /^(?:module|unit)\s/.test(line)) {
			continue;
		}
		const dashed = line.split(/\s[\u2014\u2013]\s/);
		if (dashed.length > 1) {
			if (!headline) {
				headline = dashed.slice(1).join(' \u2014 ').trim();
			}
			continue;
		}
		if (paragraph.length === 0 && /^(?:[A-Z][^.]{0,20}\.?):$/.test(line)) {
			continue; // `Kinds:` style sub-heading
		}
		paragraph.push(line);
		if (/[.!?]$/.test(line) || paragraph.length >= 5) {
			break;
		}
	}

	const description = paragraph.join(' ').replace(/\s+/g, ' ').trim() || undefined;
	return {
		headline: headline || (description ? firstSentence(description) : undefined),
		description,
		example
	};
}

function firstSentence(text) {
	const match = /^(.+?[.!?])(\s|$)/.exec(text);
	const sentence = match ? match[1] : text;
	return sentence.length > 160 ? `${sentence.slice(0, 157)}...` : sentence;
}

function splitParameters(parameters) {
	if (!parameters || !parameters.trim()) {
		return [];
	}
	return parameters.split(',').map(part => {
		const trimmed = part.trim();
		const match = /^([A-Za-z_]\w*)\s*:\s*(.+)$/.exec(trimmed);
		return match ? { name: match[1], type: match[2].trim() } : { name: trimmed, type: undefined };
	});
}

/** +A modules: `export math.add` plus `;; math.add: R0 = left -> R0 = left + right`. */
function parsePlusA(text, file, name) {
	const exported = [];
	for (const line of text.split(/\r?\n/)) {
		const match = /^[ \t]*export[ \t]+([A-Za-z_][\w.]*)/.exec(line);
		if (match && !exported.includes(match[1])) {
			exported.push(match[1]);
		}
	}

	const functions = [];
	for (const symbol of exported.slice(0, MAX_FUNCTIONS)) {
		const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const match = new RegExp(`^[ \\t]*;;[ \\t]*${escaped}[ \\t]*:[ \\t]*(.*)$`, 'm').exec(text);
		if (!match) {
			functions.push({
				name: symbol,
				signature: `${symbol}(...)`,
				description: 'The module does not document the calling convention of this routine.',
				documented: false
			});
			continue;
		}
		const detail = match[1].trim().replace(/\s+$/, '');
		const arrow = detail.split(/\s*->\s*/);
		const inputs = arrow[0].trim();
		const output = arrow.length > 1 ? arrow.slice(1).join(' -> ').trim() : undefined;
		functions.push({
			name: symbol,
			signature: output ? `${symbol}(${inputs}) -> ${output}` : `${symbol}(${inputs})`,
			description: detail,
			parameters: inputs,
			returns: output,
			documented: true
		});
	}

	return {
		name,
		language: 'plus-a',
		file,
		functions,
		types: [],
		exports: exported
	};
}

/** -A modules: `pub reuse name(params) -> type`, `pub struct X`, `impl X { reuse ... }`. */
function parseMinusA(text, file, name) {
	const functions = [];
	const types = [];
	let doc = [];
	let depth = 0;
	let scope = null; // { type, depth } while inside an `impl` block

	const takeDoc = () => {
		const value = doc.join(' ').replace(/\s+/g, ' ').trim();
		doc = [];
		return value || undefined;
	};

	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();

		if (trimmed.startsWith('///')) {
			doc.push(trimmed.slice(3).trim());
			continue;
		}
		if (trimmed.length === 0 || trimmed.startsWith('//')) {
			continue;
		}

		if (scope && depth < scope.depth) {
			scope = null;
		}

		const typeMatch = /^pub\s+(struct|enum)\s+([A-Za-z_]\w*)/.exec(trimmed);
		if (typeMatch) {
			types.push({ name: typeMatch[2], kind: typeMatch[1], description: takeDoc(), methods: [] });
			continue;
		}

		const implMatch = /^impl\s+([A-Za-z_]\w*)/.exec(trimmed);
		if (implMatch) {
			const owner = types.find(type => type.name === implMatch[1]);
			const open = (trimmed.match(/\{/g) || []).length - (trimmed.match(/\}/g) || []).length;
			if (owner) {
				scope = { type: owner, depth: depth + Math.max(1, open) };
				depth += open;
			}
			doc = [];
			continue;
		}

		const declaration = /^(pub\s+)?(?:reuse\s+)?([A-Za-z_]\w*)\s*(<[^>]*>)?\s*\(([^)]*)\)\s*(?:->\s*([^{]+?))?\s*\{/.exec(trimmed);
		if (declaration && !/^(when|loop|while|for|if|else|match|block|module|impl|struct|enum)$/.test(declaration[2])) {
			const isExported = Boolean(declaration[1]) || Boolean(scope);
			const description = takeDoc();
			if (isExported) {
				const parameters = splitParameters(declaration[4]);
				const returns = declaration[5] ? declaration[5].trim() : undefined;
				const entry = {
					name: declaration[2],
					signature: `${declaration[2]}${declaration[3] || ''}(${parameters.map(parameter => parameter.type ? `${parameter.name}: ${parameter.type}` : parameter.name).join(', ')})${returns ? ` -> ${returns}` : ''}`,
					description,
					parameters,
					returns,
					methodOf: scope ? scope.type.name : undefined,
					documented: Boolean(description)
				};
				if (scope) {
					scope.type.methods.push(entry);
				} else {
					functions.push(entry);
				}
			}
			depth += (trimmed.match(/\{/g) || []).length - (trimmed.match(/\}/g) || []).length;
			continue;
		}

		doc = [];
		depth += (trimmed.match(/\{/g) || []).length - (trimmed.match(/\}/g) || []).length;
	}

	return {
		name,
		language: 'minus-a',
		file,
		functions: functions.slice(0, MAX_FUNCTIONS),
		types,
		exports: functions.map(entry => entry.name)
	};
}

/* ------------------------------------------------------------------------- discovery */

function parseModule(file) {
	const text = readTextFile(file);
	if (!text) {
		return undefined;
	}
	const name = moduleName(text);
	if (!name) {
		return undefined;
	}
	const extension = path.extname(file).toLowerCase();
	const header = parseHeader(text, extension === '.pa' ? ';;' : '//');
	const parsed = extension === '.pa' ? parsePlusA(text, file, name) : parseMinusA(text, file, name);
	parsed.summary = header.headline;
	parsed.searchText = [
		parsed.name,
		header.headline || '',
		header.description || '',
		...parsed.functions.map(entry => `${entry.name} ${entry.name.split('.').pop()} ${entry.description || ''}`),
		...parsed.types.map(type => `${type.name} ${type.description || ''} ${type.methods.map(method => `${method.name} ${method.description || ''}`).join(' ')}`)
	].join(' ').toLowerCase();
	// The webview searches this string on every keystroke, so it is kept to a sane size.
	if (parsed.searchText.length > MAX_SEARCH_TEXT) {
		parsed.searchText = parsed.searchText.slice(0, MAX_SEARCH_TEXT);
	}
	parsed.description = header.description;
	parsed.example = header.example;

	// A module with neither exported routines nor exported types is a program, not a library.
	if (parsed.functions.length === 0 && parsed.types.length === 0) {
		return undefined;
	}
	return parsed;
}

/** Reads the catalog of one edition straight from its installed source tree. */
function discoverEdition(context, edition) {
	const state = toolchains.readState(context, edition);
	const result = {
		id: edition.id,
		label: edition.label,
		language: edition.language,
		languageLabel: edition.languageLabel,
		edition: edition.edition,
		editionLabel: edition.editionLabel,
		supportsLibraries: edition.edition === 'foundation',
		installed: Boolean(state),
		version: state ? state.version : undefined,
		commit: state ? state.commit : undefined,
		installedAt: state ? state.installedAt : undefined,
		sourceDirectory: undefined,
		libraryRoots: [],
		libraries: [],
		error: undefined
	};

	if (!state) {
		result.error = `${edition.label} is not installed.`;
		return result;
	}

	const dirs = toolchains.editionDirs(context, edition);
	const source = dirs.source;
	result.sourceDirectory = source;
	if (!fs.existsSync(source)) {
		result.error = 'The toolchain is installed but its source tree is missing, so its libraries cannot be listed. Reinstall the edition to restore it.';
		return result;
	}

	const { roots, files } = scanSource(source);
	result.libraryRoots = roots.map(root => path.relative(source, root) || '.');
	const seen = new Set();
	for (const file of files) {
		const parsed = parseModule(file);
		if (!parsed || seen.has(parsed.name)) {
			continue;
		}
		seen.add(parsed.name);
		parsed.relativePath = path.relative(source, file);
		parsed.extension = path.extname(file).slice(1);
		parsed.displayName = displayName(parsed.name);
		parsed.editionId = edition.id;
		parsed.editionLabel = edition.label;
		parsed.languageLabel = edition.languageLabel;
		result.libraries.push(parsed);
	}

	result.libraries.sort((left, right) => left.name.localeCompare(right.name));
	if (result.libraries.length === 0) {
		result.error = `No library modules were found in the source tree of ${edition.label}.`;
	}
	return result;
}

/** Every Foundation catalog, discovered once per call (the trees are small). */
function discoverAll(context) {
	return FOUNDATION_EDITIONS.map(edition => discoverEdition(context, edition));
}

function coreEditions() {
	return CORE_EDITIONS.map(edition => {
		const counterpart = toolchains.EDITIONS.find(other => other.language === edition.language && other.edition === 'foundation');
		return {
			id: edition.id,
			label: edition.label,
			language: edition.language,
			languageLabel: edition.languageLabel,
			edition: edition.edition,
			editionLabel: edition.editionLabel,
			supportsLibraries: false,
			foundationId: counterpart ? counterpart.id : undefined,
			foundationLabel: counterpart ? counterpart.label : undefined
		};
	});
}

function editionById(id) {
	return toolchains.EDITIONS.find(edition => edition.id === id);
}

function findLibrary(catalog, name) {
	return catalog ? catalog.libraries.find(library => library.name === name) : undefined;
}

/* ------------------------------------------------------------------ documentation */

/** Presentation name: `make.gui` -> `Gui`, `std.base64` -> `Base64`. */
function displayName(name) {
	const bare = String(name || '').replace(/^(?:make|std)\./, '');
	const first = bare.split('.')[0];
	return first ? first.charAt(0).toUpperCase() + first.slice(1) : String(name || '');
}

function codeFence(code, language) {
	const fence = /```/.test(code) ? '~~~~' : '```';
	return `${fence}${language || ''}\n${code.replace(/\s+$/, '')}\n${fence}`;
}

function inlineCode(text) {
	return text ? '`' + String(text).replace(/`/g, "'") + '`' : '';
}

function sentence(text) {
	const trimmed = String(text || '').trim().replace(/\s+/g, ' ');
	if (!trimmed) {
		return '';
	}
	const capitalised = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
	return /[.!?]$/.test(capitalised) ? capitalised : `${capitalised}.`;
}

/**
 * A list entry: the declaration, and the module's own description when it ships one. +A units
 * write the convention into the signature already, so they are listed by name instead of
 * repeating the same line twice.
 */
function entryLine(fn, plusA) {
	const signature = inlineCode(fn.signature);
	if (!(fn.documented && fn.description)) {
		return `- ${signature}`;
	}
	const description = sentence(fn.description);
	if (plusA) {
		return `- ${inlineCode(fn.name)} — ${description}`;
	}
	return `- ${signature} — ${description}`;
}

function undescribedNote(entries, plusA) {
	if (!entries.some(fn => !(fn.documented && fn.description))) {
		return undefined;
	}
	return plusA
		? 'Routines without a note list their name only: the unit states no register convention for them.'
		: 'Functions without a description list their declaration only: the module ships no note for them.';
}

/** Functions are listed in one block, or grouped by the first word of their name when long. */
function groupFunctions(functions) {
	if (functions.length <= GROUP_THRESHOLD) {
		return [{ title: undefined, functions }];
	}
	const groups = new Map();
	for (const fn of functions) {
		const bare = fn.name.includes('.') ? fn.name.slice(fn.name.lastIndexOf('.') + 1) : fn.name;
		const underscore = bare.indexOf('_');
		const title = underscore > 0 ? bare.slice(0, underscore) : '';
		if (!groups.has(title)) {
			groups.set(title, []);
		}
		groups.get(title).push(fn);
	}
	if (groups.size < 2) {
		return [{ title: undefined, functions }];
	}
	// One heading per family is only useful while the families are worth a heading: the runs of
	// one function names are collected under `Other` so the page does not fill with headings.
	const grouped = [];
	const other = [];
	for (const [title, entries] of groups.entries()) {
		if (entries.length < 2 && title !== '') {
			other.push(...entries);
		} else {
			grouped.push({ title, functions: entries });
		}
	}
	if (other.length) {
		grouped.push({ title: 'Other', functions: other, label: true });
	}
	if (grouped.length > MAX_GROUPS) {
		return [{ title: undefined, functions }];
	}
	grouped.sort((left, right) => {
		if (left.title === '' || right.title === '') {
			return left.title === '' ? -1 : 1;
		}
		return right.functions.length - left.functions.length || left.title.localeCompare(right.title);
	});
	return grouped;
}

/**
 * Renders the documentation page of one library. Every sentence comes from the module source or
 * from its declarations; a page never repeats the summary and never invents behaviour.
 */
function renderDocumentation(library, catalog) {
	const plusA = library.language === 'plus-a';
	const lines = [];
	const detail = String(library.description || '').trim();
	const summary = library.summary || firstSentence(detail);

	lines.push(`# ${library.displayName || displayName(library.name)}`);
	lines.push('');
	const facts = [inlineCode(library.name), `${catalog.label}${catalog.version ? ` ${catalog.version}` : ''}`];
	if (!plusA) {
		facts.push(`import ${inlineCode(library.name)}`);
	}
	lines.push(facts.join(' · '));
	lines.push('');

	lines.push('## What it is for');
	lines.push('');
	if (detail) {
		lines.push(detail);
	} else if (summary) {
		lines.push(summary);
	} else {
		lines.push('The module ships no description of its own, so there is nothing to summarise here.');
	}
	lines.push('');

	if (library.functions.length) {
		lines.push(`## Functions (${library.functions.length})`);
		lines.push('');
		if (plusA) {
			lines.push('The note after each routine lists the registers that carry its arguments and the register that carries its result, exactly as the unit writes it.');
			lines.push('');
		}
		const note = undescribedNote(library.functions, plusA);
		if (note) {
			lines.push(note);
			lines.push('');
		}
		for (const group of groupFunctions(library.functions)) {
			if (group.title !== undefined) {
				const heading = group.title === '' ? 'General' : (group.label ? 'Other' : inlineCode(group.title));
				lines.push(`### ${heading} · ${group.functions.length} functions`);
				lines.push('');
			}
			for (const fn of group.functions) {
				lines.push(entryLine(fn, plusA));
			}
			lines.push('');
		}
	}

	if (library.types.length) {
		lines.push(`## Types (${library.types.length})`);
		lines.push('');
		for (const type of library.types) {
			lines.push(`### ${type.name} · ${type.kind}`);
			lines.push('');
			lines.push(type.description
				? sentence(type.description)
				: `The module declares this ${type.kind} without a description.`);
			if (type.methods.length) {
				lines.push('');
				for (const method of type.methods) {
					lines.push(entryLine(method, plusA));
				}
			}
			lines.push('');
		}
	}

	if (library.example) {
		lines.push('## Example');
		lines.push('');
		lines.push('Copied from the module header, so it matches the installed version.');
		lines.push('');
		lines.push(codeFence(library.example, library.extension));
		lines.push('');
	}

	return lines.join('\n');
}

module.exports = {
	FOUNDATION_EDITIONS,
	CORE_EDITIONS,
	discoverAll,
	discoverEdition,
	coreEditions,
	editionById,
	findLibrary,
	renderDocumentation,
	displayName,
	moduleName,
	parseModule
};
