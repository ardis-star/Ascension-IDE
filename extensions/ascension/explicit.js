/*---------------------------------------------------------------------------------------------
 *  ASCENSION IDE
 *  The Explicit panel: a record of what the IDE did to run the user's program.
 *
 *  This is a bottom-panel view (it sits next to Terminal and Ports) and it owns its own history:
 *  nothing here depends on a terminal existing, so closing every terminal does not lose the
 *  record, and reopening one does not reset it.
 *
 *  Based on Code - OSS (https://github.com/microsoft/vscode), Copyright (c) Microsoft
 *  Corporation, licensed under the MIT License. See LICENSE.txt in the Code - OSS root.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const vscode = require('vscode');

/** The id of the panel view, as contributed in package.json. */
const VIEW_ID = 'ascension.explicit';

/** Kept for the whole session; the oldest entries are dropped once the list is this long. */
const MAX_ENTRIES = 40;

/** A single transcript or error block is truncated to its tail, which is the part with the answer. */
const MAX_TEXT = 6000;

function clip(text) {
	const value = String(text === undefined || text === null ? '' : text);
	return value.length > MAX_TEXT ? `...\n${value.slice(value.length - MAX_TEXT)}` : value;
}

function clockTime(date) {
	const pad = value => String(value).padStart(2, '0');
	return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

class ExplicitPanel {

	constructor() {
		this.entries = [];
		this.sequence = 0;
		this.view = undefined;
		this.timer = undefined;
	}

	/* ------------------------------------------------------------------ registration */

	register() {
		const provider = vscode.window.registerWebviewViewProvider(VIEW_ID, {
			resolveWebviewView: webviewView => {
				this.view = webviewView;
				webviewView.webview.options = { enableScripts: true };
				webviewView.webview.html = this.html(webviewView.webview);
				webviewView.webview.onDidReceiveMessage(message => {
					if (!message) {
						return;
					}
					if (message.type === 'ready') {
						this.post();
					} else if (message.type === 'clear') {
						this.clear();
					}
				});
				webviewView.onDidDispose(() => {
					if (this.view === webviewView) {
						this.view = undefined;
					}
				});
				this.post();
			}
		}, { webviewOptions: { retainContextWhenHidden: true } });
		return [provider];
	}

	/** Brings the view forward; the panel is opened if it is closed. */
	async show() {
		try {
			await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
			return true;
		} catch {
			return false;
		}
	}

	clear() {
		this.entries = [];
		this.post();
	}

	/* ------------------------------------------------------------------ entries */

	/** Starts one execution record and returns the handle the caller writes its result into. */
	begin(spec) {
		const entry = {
			id: ++this.sequence,
			kind: spec.kind || 'run',
			operation: spec.operation || 'Run',
			status: 'running',
			startedAt: new Date(),
			edition: spec.edition,
			version: spec.version,
			source: spec.source,
			cwd: spec.cwd,
			toolchain: spec.toolchain,
			command: spec.command,
			repo: spec.repo,
			notes: [],
			transcript: '',
			errors: '',
			exitCode: undefined,
			durationMs: undefined
		};
		this.entries.unshift(entry);
		if (this.entries.length > MAX_ENTRIES) {
			this.entries.length = MAX_ENTRIES;
		}
		this.schedule();
		return {
			entry,
			note: text => {
				entry.notes.push(String(text));
				this.schedule();
			},
			append: text => {
				entry.transcript = clip(entry.transcript + String(text === undefined ? '' : text));
				this.schedule();
			},
			set: fields => {
				Object.assign(entry, fields);
				this.schedule();
			},
			end: result => {
				entry.status = result.status || (result.code === 0 ? 'success' : 'failed');
				entry.exitCode = result.code;
				entry.durationMs = result.durationMs;
				if (result.errors) {
					entry.errors = clip(result.errors);
				}
				if (result.status === 'cancelled') {
					entry.status = 'failed';
				}
				this.post();
			}
		};
	}

	/** A one line session note (library discovery, a failed update check). */
	note(text, kind) {
		this.entries.unshift({
			id: ++this.sequence,
			kind: kind || 'info',
			operation: 'Info',
			status: 'info',
			startedAt: new Date(),
			notes: [String(text)],
			transcript: '',
			errors: '',
			exitCode: undefined,
			durationMs: undefined
		});
		if (this.entries.length > MAX_ENTRIES) {
			this.entries.length = MAX_ENTRIES;
		}
		this.schedule();
	}

	/* ------------------------------------------------------------------ view */

	schedule() {
		if (this.timer) {
			return;
		}
		// Output arrives in many small chunks; one post per frame keeps the panel smooth.
		this.timer = setTimeout(() => {
			this.timer = undefined;
			this.post();
		}, 120);
	}

	post() {
		if (!this.view) {
			return;
		}
		this.view.webview.postMessage({
			type: 'state',
			entries: this.entries.map(entry => ({
				id: entry.id,
				kind: entry.kind,
				operation: entry.operation,
				status: entry.status,
				time: clockTime(entry.startedAt),
				edition: entry.edition,
				version: entry.version,
				source: entry.source,
				cwd: entry.cwd,
				toolchain: entry.toolchain,
				command: entry.command,
				repo: entry.repo,
				exitCode: entry.exitCode,
				duration: entry.durationMs === undefined ? undefined : (entry.durationMs / 1000).toFixed(2) + ' s',
				notes: entry.notes.slice(),
				transcript: entry.transcript,
				errors: entry.errors
			}))
		});
	}

	html(webview) {
		const nonce = require('crypto').randomBytes(16).toString('base64');
		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
	:root {
		--line: var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
		--muted: var(--vscode-descriptionForeground, rgba(204, 204, 204, 0.7));
		--accent: var(--vscode-focusBorder, #8FABD4);
		--ok: var(--vscode-charts-green, #7FAE8B);
		--bad: var(--vscode-errorForeground, #E06C75);
		--code: var(--vscode-textCodeBlock-background, rgba(47, 74, 99, 0.35));
	}
	* { box-sizing: border-box; }
	body {
		margin: 0;
		padding: 0;
		font-family: var(--vscode-font-family);
		font-size: var(--vscode-font-size, 13px);
		color: var(--vscode-foreground);
		background: var(--vscode-panel-background, transparent);
		overflow-x: hidden;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 12px;
		border-bottom: 1px solid var(--line);
		font-size: 11px;
		color: var(--muted);
		position: sticky;
		top: 0;
		background: var(--vscode-panel-background, inherit);
	}
	.bar .count { color: var(--vscode-foreground); font-weight: 600; }
	.bar .spacer { margin-left: auto; }
	.bar button {
		font-family: inherit;
		font-size: 11px;
		padding: 2px 9px;
		border-radius: 3px;
		cursor: pointer;
		color: var(--vscode-button-secondaryForeground, #8FABD4);
		background: rgba(47, 74, 99, 0.9);
		border: 1px solid var(--line);
	}
	.bar button:hover { background: #3A5875; }
	.bar button:active { background: #2F4A63; }
	.bar button:focus { outline: 1px solid var(--accent); outline-offset: 1px; }
	.list { padding: 6px 12px 12px; display: flex; flex-direction: column; gap: 6px; }
	.entry { border: 1px solid var(--line); border-radius: 4px; background: var(--vscode-editor-background, transparent); }
	.head {
		display: flex;
		align-items: baseline;
		gap: 8px;
		padding: 5px 9px;
		border-bottom: 1px solid var(--line);
		font-size: 11.5px;
		white-space: nowrap;
		overflow: hidden;
	}
	.op { font-weight: 600; }
	.pill {
		font-size: 10px;
		line-height: 15px;
		padding: 0 6px;
		border-radius: 7px;
		border: 1px solid var(--line);
		color: var(--muted);
	}
	.pill.success { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 45%, transparent); }
	.pill.failed { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 45%, transparent); }
	.head .edition { color: var(--muted); overflow: hidden; text-overflow: ellipsis; }
	.head .when { margin-left: auto; color: var(--muted); flex: 0 0 auto; }
	.fields { margin: 0; padding: 6px 9px; display: grid; grid-template-columns: max-content 1fr; gap: 2px 10px; font-size: 11.5px; }
	.fields dt { color: var(--muted); white-space: nowrap; }
	.fields dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
	.fields dd code, pre { font-family: var(--vscode-editor-font-family, monospace); font-size: 11.5px; }
	.fields dd code { background: none; padding: 0; }
	.block { margin: 0 9px 7px; border-radius: 3px; background: var(--code); padding: 5px 7px; }
	.block .label { font-size: 10.5px; color: var(--muted); margin-bottom: 3px; }
	pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 220px; overflow-y: auto; }
	.errors pre { color: var(--bad); }
	details { margin: 0 9px 7px; }
	summary { font-size: 11px; color: var(--muted); cursor: pointer; }
	.summary-line { font-size: 11px; color: var(--muted); }
	.note { padding: 5px 9px; font-size: 11px; color: var(--muted); border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
	.note:last-child { border-bottom: 0; }
	.note code { font-family: var(--vscode-editor-font-family, monospace); }
	.empty { padding: 14px 12px; font-size: 12px; line-height: 1.5; color: var(--muted); }
	.empty strong { color: var(--vscode-foreground); }
	.section { padding: 8px 12px; border-bottom: 1px solid var(--line); }
	.section h4 { margin: 0 0 3px; font-size: 11px; font-weight: 600; color: var(--vscode-foreground); text-transform: none; }
	.section p { margin: 0; font-size: 11.5px; line-height: 1.5; color: var(--muted); }
	[hidden] { display: none !important; }
</style>
</head>
<body>
	<div class="bar">
		<span class="count" id="count">0 executions</span>
		<span id="hint"></span>
		<span class="spacer"></span>
		<button id="clear" title="Remove every recorded execution from this session">Clear</button>
	</div>
	<div class="empty" id="empty">
		<strong>No execution yet.</strong><br>
		Run, Build or Debug a source file and its details appear here: the operation, the edition and its
		version, the source file, the working folder, the exact command, the exit code and how long it took.
		Program output stays in the Terminal tab; this tab keeps the record.
	</div>
	<div class="list" id="list"></div>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		const list = document.getElementById('list');
		const empty = document.getElementById('empty');
		const count = document.getElementById('count');
		const hint = document.getElementById('hint');
		document.getElementById('clear').addEventListener('click', () => vscode.postMessage({ type: 'clear' }));

		function field(name, value) {
			if (value === undefined || value === null || value === '') {
				return undefined;
			}
			const dt = document.createElement('dt');
			dt.textContent = name;
			const dd = document.createElement('dd');
			if (/^(Source|Folder|Toolchain|Command|Repository)$/.test(name)) {
				const code = document.createElement('code');
				code.textContent = value;
				dd.appendChild(code);
			} else {
				dd.textContent = value;
			}
			return [dt, dd];
		}

		function renderEntry(entry) {
			const article = document.createElement('article');
			article.className = 'entry';

			const head = document.createElement('div');
			head.className = 'head';
			const op = document.createElement('span');
			op.className = 'op';
			op.textContent = entry.operation;
			const pill = document.createElement('span');
			pill.className = 'pill ' + entry.status;
			pill.textContent = entry.status === 'running' ? 'running' : (entry.status === 'success' ? 'success' : 'failed');
			head.appendChild(op);
			head.appendChild(pill);
			const edition = document.createElement('span');
			edition.className = 'edition';
			edition.textContent = [entry.edition, entry.version].filter(Boolean).join(' ');
			head.appendChild(edition);
			const when = document.createElement('span');
			when.className = 'when';
			when.textContent = [entry.time, entry.duration].filter(Boolean).join(' · ');
			head.appendChild(when);
			article.appendChild(head);

			const fields = document.createElement('dl');
			fields.className = 'fields';
			// The header already carries the time and the duration, so the fields list only what
			// the header cannot: what was run, from where, with which toolchain, and how it ended.
			const rows = [
				field('Source', entry.source),
				field('Folder', entry.cwd),
				field('Toolchain', entry.toolchain),
				field('Command', entry.command),
				field('Repository', entry.repo),
				field('Exit code', entry.exitCode === undefined ? undefined : String(entry.exitCode))
			];
			for (const row of rows) {
				if (row) {
					fields.appendChild(row[0]);
					fields.appendChild(row[1]);
				}
			}
			if (fields.childElementCount) {
				article.appendChild(fields);
			}

			for (const note of entry.notes || []) {
				const line = document.createElement('div');
				line.className = 'note';
				line.textContent = note;
				article.appendChild(line);
			}

			if (entry.errors) {
				const block = document.createElement('div');
				block.className = 'block errors';
				const label = document.createElement('div');
				label.className = 'label';
				label.textContent = 'Errors';
				const pre = document.createElement('pre');
				pre.textContent = entry.errors;
				block.appendChild(label);
				block.appendChild(pre);
				article.appendChild(block);
			}

			if (entry.transcript) {
				const details = document.createElement('details');
				const summary = document.createElement('summary');
				const lines = entry.transcript.split('\\n').length;
				summary.textContent = (entry.kind === 'debug' ? 'Debugger transcript' : 'Tool output') + ' · ' + lines + (lines === 1 ? ' line' : ' lines');
				const pre = document.createElement('pre');
				pre.textContent = entry.transcript;
				details.appendChild(summary);
				details.appendChild(pre);
				article.appendChild(details);
			}

			return article;
		}

		function renderNote(entry) {
			const line = document.createElement('div');
			line.className = 'note';
			line.textContent = (entry.notes && entry.notes[0]) || '';
			return line;
		}

		function render(entries) {
			list.innerHTML = '';
			const executions = entries.filter(entry => entry.kind !== 'info');
			count.textContent = executions.length + (executions.length === 1 ? ' execution' : ' executions');
			hint.textContent = executions.length ? 'most recent first' : '';
			empty.hidden = entries.length > 0;
			for (const entry of entries) {
				if (entry.kind === 'info') {
					list.appendChild(renderNote(entry));
				} else {
					list.appendChild(renderEntry(entry));
				}
			}
		}

		window.addEventListener('message', event => {
			if (event.data && event.data.type === 'state') {
				render(event.data.entries || []);
			}
		});
		vscode.postMessage({ type: 'ready' });
	</script>
</body>
</html>`;
	}
}

module.exports = { ExplicitPanel, VIEW_ID };
