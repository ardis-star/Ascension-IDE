/*---------------------------------------------------------------------------------------------
 *  ASCENSION IDE
 *  Invoking the +A and -A compilers and turning their diagnostics into editor
 *  diagnostics.
 *
 *  Command lines, output directories and diagnostic formats are the ones the
 *  compilers document and implement:
 *
 *    +A  manual/CLI.md   `+a run <file.pa>`, `+a build <file.pa> --build-dir <dir>`,
 *                        `+a build <file.pa> --native -o <exe>`; diagnostics are
 *                        `path:line:column: message`.
 *    -A  docs/LANGUAGE_SPEC.md and src/cli/mod.rs: `-a run`, `-a build -o`,
 *                        `-a compile -o`; diagnostics are the `File:/Line:/Code:/
 *                        Reason:/Help:` report block.
 *
 *  Based on Code - OSS (https://github.com/microsoft/vscode), Copyright (c) Microsoft
 *  Corporation, licensed under the MIT License. See LICENSE.txt in the Code - OSS root.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const path = require('path');

const { EDITIONS } = require('./toolchains');

const PLUS_A_EXTENSION = '.pa';
const MINUS_A_EXTENSION = '.ma';

function languageOf(fsPath) {
	const extension = path.extname(fsPath || '').toLowerCase();
	if (extension === PLUS_A_EXTENSION) {
		return 'plus-a';
	}
	if (extension === MINUS_A_EXTENSION) {
		return 'minus-a';
	}
	return undefined;
}

function editionSettingKey(language) {
	return language === 'plus-a' ? 'plusA' : 'minusA';
}

/** The edition the user selected for a language. */
function selectedEdition(configuration, language) {
	const choice = configuration.get(`ascension.${editionSettingKey(language)}.edition`, 'core');
	return EDITIONS.find(edition => edition.language === language && edition.edition === choice)
		|| EDITIONS.find(edition => edition.language === language && edition.edition === 'core');
}

/**
 * Build directory for a source file. Both compilers accept an explicit build
 * directory, so generated files never land in the middle of the sources.
 */
function artifactPaths(fsPath) {
	const directory = path.dirname(fsPath);
	const buildDirectory = path.join(directory, '.ascension', 'build');
	const stem = path.basename(fsPath, path.extname(fsPath));
	return { directory, buildDirectory, stem };
}

/** The single compiler invocation behind Run and Build. */
function compileCommand(edition, binary, action, fsPath) {
	const { directory, buildDirectory, stem } = artifactPaths(fsPath);
	if (edition.language === 'plus-a') {
		if (action === 'run') {
			return { command: binary, args: ['run', fsPath], cwd: directory };
		}
		if (action === 'build') {
			return { command: binary, args: ['build', fsPath, '--build-dir', buildDirectory], cwd: directory };
		}
		return { command: binary, args: ['build', fsPath, '--native', '-o', path.join(buildDirectory, stem)], cwd: directory };
	}
	if (action === 'run') {
		return { command: binary, args: ['run', fsPath], cwd: directory };
	}
	if (action === 'build') {
		return { command: binary, args: ['build', fsPath, '-o', path.join(buildDirectory, stem)], cwd: directory };
	}
	return { command: binary, args: ['compile', fsPath, '-o', path.join(buildDirectory, stem + '.s')], cwd: directory };
}

/**
 * +A diagnostics: `path:line:column: message`. Verification and I/O failures use
 * `path: message` and carry no position, so they are reported without inventing
 * one.
 */
function parsePlusADiagnostics(output) {
	const diagnostics = [];
	for (const rawLine of (output || '').split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line) {
			continue;
		}
		const located = /^(.*?):(\d+):(\d+):\s*(.+)$/.exec(line);
		if (located) {
			diagnostics.push({
				file: located[1],
				line: Number(located[2]),
				column: Number(located[3]),
				message: located[4],
				severity: 'error'
			});
			continue;
		}
		const fileOnly = /^([^\s:][^:]*\.(?:pa|a|avm)):\s*(.+)$/.exec(line);
		if (fileOnly) {
			diagnostics.push({ file: fileOnly[1], message: fileOnly[2], severity: 'error' });
		}
	}
	return diagnostics;
}

/**
 * -A diagnostics: a report block per error.
 *
 *   -A Core Edition: error
 *     File:    hello.ma
 *     Line:    12:5
 *     Code:    E_TYPE (type check)
 *     Reason:  a condition must be bool (on/off), found int
 *     Help:    compare explicitly, e.g. `when x != 0`
 */
function parseMinusADiagnostics(output) {
	const reports = [];
	let current;
	const flush = () => {
		if (current && (current.reason || current.message)) {
			reports.push(current);
		}
		current = undefined;
	};
	for (const rawLine of (output || '').split(/\r?\n/)) {
		const line = rawLine.replace(/\s+$/, '');
		if (/^\s*File:\s*/.test(line)) {
			flush();
			current = { file: /^\s*File:\s*(.+)$/.exec(line)[1].trim() };
			continue;
		}
		if (!current) {
			continue;
		}
		const position = /^\s*Line:\s*(\d+):(\d+)\s*$/.exec(line);
		if (position) {
			current.line = Number(position[1]);
			current.column = Number(position[2]);
			continue;
		}
		const code = /^\s*Code:\s*(\S+)(?:\s*\(([^)]*)\))?\s*$/.exec(line);
		if (code) {
			current.code = code[1];
			continue;
		}
		const reason = /^\s*Reason:\s*(.+)$/.exec(line);
		if (reason) {
			current.reason = reason[1].trim();
			continue;
		}
		const help = /^\s*Help:\s*(.+)$/.exec(line);
		if (help) {
			current.help = help[1].trim();
			continue;
		}
	}
	flush();

	return reports.map(report => ({
		file: report.file,
		line: report.line,
		column: report.column,
		// The compiler's own wording is preserved; the hint is appended, not paraphrased.
		message: report.help ? `${report.reason}\nHelp: ${report.help}` : report.reason,
		severity: 'error'
	})).filter(report => !!report.message);
}

function parseDiagnostics(language, output) {
	return language === 'plus-a' ? parsePlusADiagnostics(output) : parseMinusADiagnostics(output);
}

/**
 * The -A backend assembles and links with `cc -x assembler -pthread`. Debugging
 * reproduces exactly that link step and adds `-g`, so the executable that runs
 * under the debugger is the program the compiler would have produced.
 */
function minusALinkCommand(cwd, assemblyFile, executableFile) {
	return {
		command: 'cc',
		// Mirrors the compiler's own `cc -x assembler <file> -o <out> -lm`, with
		// `-g` added so gdb has frame information for the C runtime.
		args: ['-x', 'assembler', '-pthread', '-g', assemblyFile, '-o', executableFile, '-lm'],
		cwd
	};
}

function debuggerCommand(debuggerPath, executable, cwd) {
	return {
		command: debuggerPath,
		args: [
			'--batch',
			'--nx',
			'-ex', 'set pagination off',
			'-ex', 'set confirm off',
			'-ex', 'run',
			'-ex', 'bt',
			'-ex', 'info registers',
			'--args', executable
		],
		cwd
	};
}

module.exports = {
	languageOf,
	selectedEdition,
	editionSettingKey,
	artifactPaths,
	compileCommand,
	parseDiagnostics,
	parsePlusADiagnostics,
	parseMinusADiagnostics,
	minusALinkCommand,
	debuggerCommand
};
