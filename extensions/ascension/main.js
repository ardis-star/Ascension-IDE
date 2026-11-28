/*---------------------------------------------------------------------------------------------
 *  ASCENSION IDE
 *  Language manager, Run/Build/Debug and diagnostics for the ASCENSION language family.
 *
 *  Based on Code - OSS (https://github.com/microsoft/vscode), Copyright (c) Microsoft
 *  Corporation, licensed under the MIT License. See LICENSE.txt in the Code - OSS root.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const { ExplicitPanel } = require('./explicit');

const toolchains = require('./toolchains');
const compiler = require('./compiler');
const { LibraryController, SCHEME: LIBRARY_SCHEME } = require('./libraryView');
const { exec, findExecutable } = require('./util');

const STATE_MISSING = 'ascension.missing';
const STATE_OUTDATED = 'ascension.outdated';
const STATE_CURRENT = 'ascension.current';
const UPDATE_CHECK_INTERVAL = 60 * 60 * 1000;
const STARTUP_CHECK_DELAY = 8000;

let program;   // the clean terminal: program output only
let explicit;  // the Explicit panel: what the IDE ran, and how it ended
let diagnostics;
let manager;
let libraries;
let context;

/** Editions whose installation or update is currently running. */
const installing = new Set();

/** The four entries of the language manager, with what was found for each. */
class LanguageManagerProvider {

	constructor(extensionContext) {
		this.extensionContext = extensionContext;
		this.entries = toolchains.EDITIONS.map(edition => ({ edition, state: toolchains.readState(extensionContext, edition) }));
		this.emitter = new vscode.EventEmitter();
		this.onDidChangeTreeData = this.emitter.event;
		this.lastCheck = undefined;
	}

	fire() {
		this.emitter.fire();
	}

	getTreeItem(entry) {
		const edition = entry.edition;
		const state = entry.state;
		const updateAvailable = !!entry.status && entry.status.updateAvailable;

		const item = new vscode.TreeItem(edition.label, vscode.TreeItemCollapsibleState.None);
		item.id = edition.id;
		item.description = state
			? (updateAvailable ? `${state.version} · update available` : state.version)
			: 'Not installed';
		item.contextValue = !state ? STATE_MISSING : updateAvailable ? STATE_OUTDATED : STATE_CURRENT;
		item.iconPath = new vscode.ThemeIcon(!state ? 'cloud-download' : updateAvailable ? 'arrow-up' : 'check');

		const tooltip = new vscode.MarkdownString();
		tooltip.appendMarkdown(`**${edition.label}**\n\n`);
		tooltip.appendMarkdown(`${edition.repo}\n\n`);
		if (state) {
			tooltip.appendText(`Installed: ${state.compilerVersion || state.version}\n`);
			if (state.commit) {
				tooltip.appendText(`Commit: ${state.commit.slice(0, 12)}${state.tag ? ` (${state.tag})` : ''}\n`);
			}
			if (updateAvailable) {
				tooltip.appendText(`Update available: ${entry.status.reason}\n`);
			}
		} else {
			tooltip.appendText('Not installed\n');
		}
		if (entry.error) {
			tooltip.appendText(`Update check failed: ${entry.error}\n`);
		}
		item.tooltip = tooltip;

		if (!state) {
			item.command = { command: 'ascension.install', title: 'Install', arguments: [entry] };
		} else if (updateAvailable) {
			item.command = { command: 'ascension.update', title: 'Update', arguments: [entry] };
		}
		return item;
	}

	getChildren() {
		return this.entries;
	}

	entryFor(edition) {
		return this.entries.find(entry => entry.edition.id === edition.id);
	}

	/**
	 * Refresh all four entries: read what is installed, then ask each repository
	 * (independently) what it currently publishes.
	 */
	async refresh(options) {
		options = options || {};
		const checkedAt = new Date();
		const results = await Promise.all(toolchains.EDITIONS.map(async edition => {
			const state = toolchains.readState(this.extensionContext, edition);
			try {
				const remote = await toolchains.discover(edition);
				return { edition, state, status: toolchains.updateStatus(state, remote), remote };
			} catch (error) {
				if (!options.quiet) {
					explicit.note(`Update check for ${edition.label} failed: ${error.message || error}`);
				}
				return { edition, state, status: undefined, error: error.message || String(error) };
			}
		}));
		this.entries = results;
		this.lastCheck = checkedAt;
		this.fire();
		return results;
	}
}

/* ------------------------------------------------------------------ diagnostics */

function reportDiagnostics(language, fileFsPath, compilerOutput, workingDirectory) {
	diagnostics.clear();
	const parsed = compiler.parseDiagnostics(language, compilerOutput);
	const byFile = new Map();
	for (const item of parsed) {
		let target = fileFsPath;
		if (item.file) {
			target = path.isAbsolute(item.file) ? item.file : path.resolve(workingDirectory || path.dirname(fileFsPath), item.file);
		}
		const line = item.line ? item.line - 1 : 0;
		const column = item.column ? item.column - 1 : 0;
		const range = new vscode.Range(line, column, line, column + 1);
		const diagnostic = new vscode.Diagnostic(range, item.message, vscode.DiagnosticSeverity.Error);
		diagnostic.source = language === 'plus-a' ? '+A' : '-A';
		if (!byFile.has(target)) {
			byFile.set(target, []);
		}
		byFile.get(target).push(diagnostic);
	}
	for (const [file, items] of byFile) {
		diagnostics.set(vscode.Uri.file(file), items);
	}
	return parsed.length;
}

function clearDiagnostics() {
	diagnostics.clear();
}

/* ------------------------------------------------------------------ execution */

function activeTarget() {
	const editor = vscode.window.activeTextEditor;
	if (!editor) {
		vscode.window.showErrorMessage('ASCENSION: open a +A (.pa) or -A (.ma) file first.');
		return undefined;
	}
	const fsPath = editor.document.uri.fsPath;
	const language = compiler.languageOf(fsPath);
	if (!language) {
		vscode.window.showErrorMessage('ASCENSION: the active file is not a +A (.pa) or -A (.ma) source file.');
		return undefined;
	}
	return { editor, fsPath, language };
}

async function resolvedEdition(language) {
	const configuration = vscode.workspace.getConfiguration();
	const edition = compiler.selectedEdition(configuration, language);
	const binary = toolchains.binaryPath(context, edition);
	if (binary) {
		return { edition, binary };
	}

	const choice = await vscode.window.showWarningMessage(
		`ASCENSION: the ${edition.label} compiler is not installed.`,
		'Install',
		'Open Language Manager');
	if (choice === 'Install') {
		await installEdition(edition, 'install');
		const installed = toolchains.binaryPath(context, edition);
		if (installed) {
			return { edition, binary: installed };
		}
	} else if (choice === 'Open Language Manager') {
		await vscode.commands.executeCommand('workbench.view.extension.ascension');
	}
	return undefined;
}

async function saveIfDirty(editor) {
	if (editor.document.isDirty) {
		await editor.document.save();
	}
}

function quotedCommand(command) {
	return [command.command, ...command.args]
		.map(part => (part.includes(' ') ? `"${part}"` : part))
		.join(' ');
}

/**
 * Runs one compiler command and records it.
 *
 * The Explicit entry always gets the operation, the edition, the source file, the folder, the
 * toolchain, the exact command, the exit code, the duration and any error text. What the command
 * prints goes to `sink`: the clean terminal for a run (nothing but the program there) and the
 * Explicit entry itself for a build or a debug session, where that output is the operation.
 */
async function invoke(resolved, action, fsPath, sink, record) {
	const command = compiler.compileCommand(resolved.edition, resolved.binary, action, fsPath);
	if (action !== 'run') {
		fs.mkdirSync(compiler.artifactPaths(fsPath).buildDirectory, { recursive: true });
	}
	const startedAt = Date.now();
	record.set({
		source: fsPath,
		cwd: command.cwd,
		toolchain: resolved.binary,
		command: quotedCommand(command)
	});
	const result = await exec(command.command, command.args, {
		cwd: command.cwd,
		onOutput: text => sink.append(text)
	});
	return { command, result, startedAt, durationMs: Date.now() - startedAt };
}

async function execute(action) {
	const target = activeTarget();
	if (!target) {
		return;
	}
	await saveIfDirty(target.editor);
	clearDiagnostics();

	const resolved = await resolvedEdition(target.language);
	if (!resolved) {
		return;
	}

	// A run shows the program's own output; a build has no program, so its tab is Explicit.
	const clean = action === 'run';
	const label = action === 'run' ? 'Run' : 'Build';
	const record = explicit.begin({
		kind: action,
		operation: label,
		edition: resolved.edition.label,
		version: resolved.edition.version
	});

	if (clean) {
		const shown = program.show();
		if (!shown) {
			vscode.window.showErrorMessage(
				'ASCENSION Run: the integrated terminal could not be created. The program is still run, and the record is kept in the Explicit panel.');
			await explicit.show();
		}
	} else {
		await explicit.show();
	}

	const { result, durationMs } = await invoke(resolved, action, target.fsPath, clean ? program : record, record);
	const diagnosticsCount = reportDiagnostics(target.language, target.fsPath, result.stderr, path.dirname(target.fsPath));
	record.end({ code: result.code, durationMs, errors: result.stderr });
	if (result.code === 0) {
		return;
	}

	// A failed run may have printed nothing (a compiler that exits quietly, a program that
	// stops before its first line), so the terminal says once why it ended the way it did.
	if (clean && !result.stderr.trim()) {
		program.appendLine(`Program stopped with exit code ${result.code}.`);
	}
	const detail = diagnosticsCount > 0 ? `${diagnosticsCount} error(s)` : `exit ${result.code}`;
	vscode.window.showErrorMessage(`ASCENSION ${label}: ${resolved.edition.label} failed (${detail}).`, 'Show Details')
		.then(choice => choice && explicit.show());
}

/* ------------------------------------------------------------------ debugging */

/**
 * Debugging, as far as the compilers actually allow it.
 *
 * Neither toolchain emits source-level debug information: +A has no debug flags
 * (manual/CLI.md) and -A generates plain x86-64 assembly without line tables. So
 * Debug builds the program the same way Build does, adds `-g` where the linker is
 * ours (-A), and runs the resulting executable under gdb in batch mode, reporting
 * its output and backtrace. There is no source-level stepping to offer, and none
 * is claimed.
 */
async function executeDebug() {
	const target = activeTarget();
	if (!target) {
		return;
	}
	await saveIfDirty(target.editor);
	clearDiagnostics();

	const resolved = await resolvedEdition(target.language);
	if (!resolved) {
		return;
	}

	const debuggerPath = findExecutable('gdb');
	if (!debuggerPath) {
		vscode.window.showErrorMessage('ASCENSION Debug: gdb was not found. Debugging an ASCENSION program requires a system debugger (gdb).');
		return;
	}

	const { directory, buildDirectory, stem } = compiler.artifactPaths(target.fsPath);
	fs.mkdirSync(buildDirectory, { recursive: true });

	// Debugging is all operation and no program output of its own, so the session is Explicit.
	const record = explicit.begin({
		kind: 'debug',
		operation: 'Debug',
		edition: resolved.edition.label,
		version: resolved.edition.version
	});
	record.note('Note: +A and -A emit no source-level debug information, so this session uses gdb at machine level (registers and backtrace).');
	await explicit.show();

	// 1. Produce an executable the way the compiler does.
	const buildAction = 'debug';
	const build = await invoke(resolved, buildAction, target.fsPath, record, record);
	if (build.result.code !== 0) {
		const count = reportDiagnostics(target.language, target.fsPath, build.result.stderr, directory);
		if (resolved.edition.language === 'plus-a') {
			record.note('+A builds natively only for the documented native subset of the instruction set (manual/JIT-AOT.md). ' +
				'Programs outside that subset can be run with Run, but not debugged with gdb.');
		}
		record.end({ code: build.result.code, durationMs: build.durationMs, errors: build.result.stderr });
		vscode.window.showErrorMessage(
			count > 0
				? `ASCENSION Debug: ${resolved.edition.label} could not build the program (${count} error(s)).`
				: `ASCENSION Debug: ${resolved.edition.label} could not build the program (exit ${build.result.code}).`,
			'Show Details').then(choice => choice && explicit.show());
		return;
	}

	let executable;
	if (resolved.edition.language === 'plus-a') {
		executable = build.command.args[build.command.args.length - 1];
	} else {
		// -A: assemble and link the compiler's own assembly output, with debug info.
		const assembly = path.join(buildDirectory, stem + '.s');
		executable = path.join(buildDirectory, stem);
		const cc = findExecutable('cc') || findExecutable('gcc') || findExecutable('clang');
		if (!cc) {
			record.end({ code: -1, durationMs: Date.now() - build.startedAt, errors: 'No C toolchain (cc) was found; the -A backend needs it to link the program.' });
			vscode.window.showErrorMessage('ASCENSION Debug: no C toolchain (cc) was found; the -A backend needs it to link the program.');
			return;
		}
		const link = compiler.minusALinkCommand(directory, assembly, executable);
		record.note(`Linker: ${cc} ${link.args.join(' ')}`);
		const linked = await exec(cc, link.args, { cwd: link.cwd, onOutput: text => record.append(text) });
		if (linked.code !== 0) {
			record.end({ code: linked.code, durationMs: Date.now() - build.startedAt, errors: linked.stderr });
			vscode.window.showErrorMessage(`ASCENSION Debug: linking the -A program failed (exit ${linked.code}).`, 'Show Details')
				.then(choice => choice && explicit.show());
			return;
		}
	}

	// 2. Run it under gdb.
	const debug = compiler.debuggerCommand(debuggerPath, executable, directory);
	record.note(`Debugger: ${debug.command} ${debug.args.join(' ')}`);
	const session = await exec(debug.command, debug.args, { cwd: debug.cwd, onOutput: text => record.append(text) });
	// gdb in batch mode exits non-zero once the inferior is gone (the trailing
	// `bt` has no stack to show), so report what happened to the program itself.
	const transcript = `${session.stdout || ''}\n${session.stderr || ''}`;
	const finished = /exited normally|exited with code 0/.test(transcript);
	record.end({
		code: finished ? 0 : session.code,
		durationMs: Date.now() - build.startedAt,
		errors: finished ? '' : (session.stderr || '')
	});
}

/* ------------------------------------------------------------------ language manager */

async function applyEditionSelection(edition) {
	const configuration = vscode.workspace.getConfiguration();
	const key = `ascension.${compiler.editionSettingKey(edition.language)}.edition`;
	const current = compiler.selectedEdition(configuration, edition.language);
	if (current && current.id === edition.id) {
		return;
	}
	const currentInstalled = current && toolchains.binaryPath(context, current);
	if (!currentInstalled) {
		await configuration.update(key, edition.edition, vscode.ConfigurationTarget.Global);
	}
}

async function installEdition(edition, mode) {
	if (!edition || installing.has(edition.id)) {
		return undefined;
	}
	installing.add(edition.id);
	const record = explicit.begin({
		kind: 'install',
		operation: mode === 'update' ? 'Update' : 'Install',
		edition: edition.label,
		version: edition.version,
		repo: edition.repo
	});
	const startedAt = Date.now();
	try {
		const state = await vscode.window.withProgress({
			location: vscode.ProgressLocation.Notification,
			title: `${mode === 'update' ? 'Updating' : 'Installing'} ${edition.label}`,
			cancellable: true
		}, (progress, token) => toolchains.install(context, edition, {
			token,
			report: message => progress.report({ message }),
			output: text => record.append(text)
		}));
		record.end({ code: 0, durationMs: Date.now() - startedAt });

		await applyEditionSelection(edition);
		if (manager) {
			const entries = await manager.refresh({ quiet: true });
			syncLibraryUpdateStatus(entries);
		}
		if (libraries) {
			libraries.refresh();
		}
		vscode.window.showInformationMessage(
			`ASCENSION: ${edition.label} ${state.version} ${mode === 'update' ? 'updated' : 'installed'}.`);
		return state;
	} catch (error) {
		if (error && error.code === 'cancelled') {
			record.end({ code: -1, durationMs: Date.now() - startedAt, status: 'cancelled', errors: 'Cancelled.' });
			return undefined;
		}
		const message = (error && error.message) || String(error);
		record.end({ code: -1, durationMs: Date.now() - startedAt, errors: message });
		vscode.window.showErrorMessage(`ASCENSION: ${message}`, 'Show Details')
			.then(choice => choice && explicit.show());
		return undefined;
	} finally {
		installing.delete(edition.id);
	}
}

let updateTimer;

const RECENT_CHECK_MS = 5 * 60 * 1000;

async function checkForUpdates(options) {
	options = options || {};
	if (!manager) {
		return;
	}
	// The startup check and the first scheduled check happen seconds apart: reuse the answer
	// instead of asking every repository twice.
	let entries = options.entries;
	if (!entries && manager.lastCheck && Date.now() - manager.lastCheck.getTime() < RECENT_CHECK_MS) {
		entries = manager.entries;
	}
	entries = entries || await manager.refresh({ quiet: true });
	syncLibraryUpdateStatus(entries);
	const outdated = entries.filter(entry => entry.state && entry.status && entry.status.updateAvailable);
	if (outdated.length === 0) {
		return;
	}
	if (!options.autoUpdate) {
		vscode.window.showInformationMessage(
			`ASCENSION: ${outdated.length} toolchain update(s) available.`, 'Open Language Manager')
			.then(choice => choice && vscode.commands.executeCommand('workbench.view.extension.ascension'));
		return;
	}
	for (const entry of outdated) {
		await installEdition(entry.edition, 'update');
	}
}

function scheduleUpdateChecks() {
	if (updateTimer) {
		clearInterval(updateTimer);
		updateTimer = undefined;
	}
	const enabled = vscode.workspace.getConfiguration().get('ascension.autoUpdate', true);
	if (!enabled) {
		return;
	}
	setTimeout(() => {
		checkForUpdates({ autoUpdate: true });
	}, STARTUP_CHECK_DELAY);
	updateTimer = setInterval(() => {
		checkForUpdates({ autoUpdate: vscode.workspace.getConfiguration().get('ascension.autoUpdate', true) });
	}, UPDATE_CHECK_INTERVAL);
}

const AUTO_UPDATE_CONTEXT = 'ascension.autoUpdateEnabled';

/** Keeps the Language Manager header button in sync with the setting. */
function syncAutoUpdateContext() {
	vscode.commands.executeCommand('setContext', AUTO_UPDATE_CONTEXT,
		vscode.workspace.getConfiguration().get('ascension.autoUpdate', true));
}

async function setAutoUpdate(enabled) {
	await vscode.workspace.getConfiguration().update('ascension.autoUpdate', enabled, vscode.ConfigurationTarget.Global);
	syncAutoUpdateContext();
	scheduleUpdateChecks();
}

/**
 * The clean terminal: a pseudo terminal that renders nothing but what a program writes.
 *
 * VS Code disposes a terminal when its tab is closed, and a disposed instance cannot be used
 * again: its write emitter is gone and `show()` no longer brings anything up. The wrapper
 * therefore watches for that close, forgets the dead instance, and creates a fresh one the next
 * time something needs it. Run therefore never holds on to a terminal that no longer exists, and
 * never needs the user to create one by hand.
 */
function createTerminalLog(name) {
	let terminal;
	let write;
	let opened = false;
	const pending = [];

	const forget = () => {
		terminal = undefined;
		opened = false;
	};

	// Registered once: a closed tab (the user's action, or a window reload) drops the reference.
	const listener = vscode.window.onDidCloseTerminal(closedTerminal => {
		if (closedTerminal === terminal) {
			forget();
		}
	});

	const alive = () => Boolean(terminal) && !terminal.exitStatus && vscode.window.terminals.indexOf(terminal) >= 0;

	const create = () => {
		const onDidWrite = new vscode.EventEmitter();
		const onDidClose = new vscode.EventEmitter();
		write = text => {
			if (opened) {
				onDidWrite.fire(text);
			} else {
				pending.push(text);
			}
		};
		opened = false;
		terminal = vscode.window.createTerminal({
			name,
			pty: {
				onDidWrite: onDidWrite.event,
				onDidClose: onDidClose.event,
				open() {
					// A pseudo terminal only renders writes once VS Code has attached it; anything
					// produced before that (a compiler finishing in milliseconds is common here) is
					// buffered and flushed here, so nothing is dropped.
					opened = true;
					for (const text of pending.splice(0)) {
						onDidWrite.fire(text);
					}
				},
				close() { onDidClose.fire(); },
				handleInput() { }
			}
		});
		return terminal;
	};

	const ensure = () => {
		if (!alive()) {
			forget();
			create();
		}
		return terminal;
	};

	const append = text => {
		const chunk = String(text === undefined ? '' : text).replace(/\r?\n/g, '\r\n');
		try {
			ensure();
		} catch {
			// No terminal could be created (no pty support, shutting down): keep the text so a
			// later terminal still shows it instead of losing the run.
			pending.push(chunk);
			return;
		}
		write(chunk);
	};

	return {
		append,
		appendLine: text => append((text === undefined ? '' : String(text)) + '\n'),
		/** Shows the terminal, creating a fresh one if the old tab is gone. Reports failure. */
		show: () => {
			for (let attempt = 0; attempt < 2; attempt++) {
				try {
					const target = ensure();
					target.show(true);
					return true;
				} catch {
					forget();
				}
			}
			return false;
		},
		dispose: () => {
			listener.dispose();
			if (terminal) {
				terminal.dispose();
			}
			forget();
			pending.length = 0;
		}
	};
}

/* ------------------------------------------------------------------ activation */

/**
 * Puts the Explicit tab next to Terminal and Ports, once per installation.
 *
 * A panel view only appears in the tab row after it has been opened, so the view is opened here
 * without taking the keyboard focus; the Terminal is then made the active tab again, which is
 * where the panel already was. The flag keeps this from fighting a user who closed the view on
 * purpose, and a later launch restores the tab from its saved state.
 */
async function revealExplicitTab(extensionContext) {
	const KEY = 'ascension.explicit.panelTab';
	if (extensionContext.globalState.get(KEY, false)) {
		return;
	}
	try {
		await vscode.commands.executeCommand('ascension.explicit.focus', { preserveFocus: true });
		await extensionContext.globalState.update(KEY, true);
	} catch {
		return;
	}
	try {
		await vscode.commands.executeCommand('workbench.panel.terminal.focus', { preserveFocus: true });
	} catch {
		// The terminal view may be hidden in this layout; the Explicit tab is what matters.
	}
}

function activate(extensionContext) {
	context = extensionContext;
	program = createTerminalLog('ASCENSION');
	explicit = new ExplicitPanel();
	diagnostics = vscode.languages.createDiagnosticCollection('ascension');
	manager = new LanguageManagerProvider(extensionContext);

	libraries = new LibraryController(extensionContext, {
		report: line => explicit.note(line)
	});

	extensionContext.subscriptions.push(
		program,
		...explicit.register(),
		diagnostics,
		vscode.window.registerTreeDataProvider('ascension.languages', manager),
		libraries.register(),
		vscode.workspace.registerTextDocumentContentProvider(LIBRARY_SCHEME, libraries.documents),
		vscode.commands.registerCommand('ascension.libraries.refresh', () => libraries.refresh()),
		vscode.commands.registerCommand('ascension.libraries.read', async argument => {
			const name = argument && argument.name ? argument.name : argument && argument.library ? argument.library.name : undefined;
			if (name) {
				await libraries.open(name, argument.editionId);
			}
		}),
		vscode.commands.registerCommand('ascension.run', () => execute('run')),
		vscode.commands.registerCommand('ascension.build', () => execute('build')),
		vscode.commands.registerCommand('ascension.debug', () => executeDebug()),
		vscode.commands.registerCommand('ascension.showOutput', () => explicit.show()),
		vscode.commands.registerCommand('ascension.refresh', async () => {
			const entries = await manager.refresh();
			syncLibraryUpdateStatus(entries);
			if (libraries) {
				libraries.refresh();
			}
			await checkForUpdates({
				autoUpdate: vscode.workspace.getConfiguration().get('ascension.autoUpdate', true),
				entries
			});
		}),
		vscode.commands.registerCommand('ascension.install', async entry => {
			const edition = entry && entry.edition
				? entry.edition
				: toolchains.EDITIONS.find(candidate => !toolchains.binaryPath(context, candidate));
			if (edition) {
				await installEdition(edition, 'install');
			}
		}),
		vscode.commands.registerCommand('ascension.update', async entry => {
			if (entry && entry.edition) {
				await installEdition(entry.edition, 'update');
			}
		}),
		vscode.commands.registerCommand('ascension.disableAutoUpdate', () => setAutoUpdate(false)),
		vscode.commands.registerCommand('ascension.enableAutoUpdate', () => setAutoUpdate(true)),
		vscode.workspace.onDidChangeConfiguration(event => {
			if (event.affectsConfiguration('ascension.autoUpdate')) {
				syncAutoUpdateContext();
				scheduleUpdateChecks();
			}
		})
	);

	// Startup: show what is installed right away, then look for new versions.
	syncAutoUpdateContext();
	manager.fire();
	revealExplicitTab(extensionContext);
	manager.refresh({ quiet: true }).then(syncLibraryUpdateStatus, () => {});
	scheduleUpdateChecks();
}

/** The Libraries view shows the same update verdict as the Language Manager. */
function syncLibraryUpdateStatus(entries) {
	if (libraries && entries) {
		libraries.setUpdateStatus(entries);
	}
}

function deactivate() {
	if (updateTimer) {
		clearInterval(updateTimer);
		updateTimer = undefined;
	}
}

module.exports = { activate, deactivate };
