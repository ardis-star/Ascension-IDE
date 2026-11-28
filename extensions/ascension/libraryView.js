/*---------------------------------------------------------------------------------------------
 *  ASCENSION IDE
 *  The Libraries view: catalogs discovered from the installed Foundation toolchains and the
 *  documentation pages generated from the module sources.
 *
 *  Based on Code - OSS (https://github.com/microsoft/vscode), Copyright (c) Microsoft
 *  Corporation, licensed under the MIT License. See LICENSE.txt in the Code - OSS root.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const crypto = require('crypto');
const vscode = require('vscode');

const libraries = require('./libraries');
const toolchains = require('./toolchains');

const SELECTED_KEY = 'ascension.libraries.edition';
const SCHEME = 'ascension-library';

function truncate(text, max) {
	const value = String(text || '').replace(/\s+/g, ' ').trim();
	return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

/**
 * Generated documentation is exposed as read-only documents, one per library, so a page
 * opens in a normal editor tab: searchable, scrollable, previewable as Markdown.
 */
class LibraryDocumentProvider {

	constructor(controller) {
		this.controller = controller;
		this.emitter = new vscode.EventEmitter();
		this.onDidChange = this.emitter.event;
		this.opened = new Set();
	}

	/** Forces the pages that are already open to be re-read after the catalog changed. */
	invalidate() {
		for (const opened of this.opened) {
			this.emitter.fire(vscode.Uri.parse(opened));
		}
		this.opened.clear();
	}

	provideTextDocumentContent(uri) {
		this.opened.add(uri.toString());
		return this.controller.documentFor(uri);
	}
}

class LibraryController {

	constructor(context, hooks) {
		this.context = context;
		this.hooks = hooks || {};
		this.updateStatus = new Map();
		this.catalogs = [];
		this.coreEditions = libraries.coreEditions();
		this.views = new Set();
		this.selection = context.globalState.get(SELECTED_KEY);
		this.documents = new LibraryDocumentProvider(this);
		this.lastDiscovery = undefined;
	}

	/* ------------------------------------------------------------------ catalogs */

	discover() {
		this.catalogs = libraries.discoverAll(this.context);
		this.lastDiscovery = new Date();
		for (const view of this.views) {
			view.update();
		}
		for (const catalog of this.catalogs) {
			this.hooks.report && this.hooks.report(`Libraries: ${catalog.libraries.length} modules discovered in ${catalog.label}${catalog.installed ? '' : ' (not installed)'}`);
		}
		return this.catalogs;
	}

	/**
	 * Catalogs are read on first use instead of on activation: a window that never opens the
	 * Libraries view never reads the toolchain source tree, and `refresh()` is still the
	 * explicit rescan for when the installed edition changes.
	 */
	ensureDiscovered() {
		if (!this.catalogs.length) {
			this.catalogs = libraries.discoverAll(this.context);
			this.lastDiscovery = new Date();
		}
		return this.catalogs;
	}

	setUpdateStatus(entries) {
		this.updateStatus = new Map();
		for (const entry of entries || []) {
			this.updateStatus.set(entry.edition.id, entry.status ? entry.status.updateAvailable : false);
		}
		for (const view of this.views) {
			view.update();
		}
	}

	refresh() {
		this.discover();
		this.documents.invalidate();
	}

	catalogFor(id) {
		const known = this.catalogs.find(catalog => catalog.id === id);
		if (known) {
			return known;
		}
		// A Foundation edition that was not part of the last scan (selected before the first
		// discovery finished, or installed since) is read here instead of being reported missing.
		const edition = libraries.editionById(id);
		if (!edition || edition.edition !== 'foundation') {
			return undefined;
		}
		const catalog = libraries.discoverEdition(this.context, edition);
		this.catalogs = this.catalogs.concat([catalog]);
		return catalog;
	}

	/** The edition currently shown: the saved one when it is a Foundation edition. */
	selectedId() {
		// Core editions are selectable too: the view explains where their libraries live.
		const known = toolchains.EDITIONS.some(edition => edition.id === this.selection);
		if (this.selection && known) {
			return this.selection;
		}
		const installed = this.catalogs.filter(catalog => catalog.installed);
		if (installed.length) {
			return installed[0].id;
		}
		return this.catalogs.length ? this.catalogs[0].id : undefined;
	}

	async select(id) {
		this.selection = id;
		await this.context.globalState.update(SELECTED_KEY, id);
		for (const view of this.views) {
			view.update();
		}
	}

	/* ------------------------------------------------------------------ view model */

	state() {
		this.ensureDiscovered();
		const selectedId = this.selectedId();
		const selected = this.catalogFor(selectedId);
		const editions = toolchains.EDITIONS.map(edition => {
			const catalog = this.catalogFor(edition.id);
			return {
				id: edition.id,
				label: edition.label,
				languageLabel: edition.languageLabel,
				editionLabel: edition.editionLabel,
				supportsLibraries: edition.edition === 'foundation',
				installed: catalog ? catalog.installed : Boolean(toolchains.readState(this.context, edition)),
				version: catalog ? catalog.version : undefined,
				count: catalog ? catalog.libraries.length : 0,
				updateAvailable: Boolean(this.updateStatus.get(edition.id))
			};
		});

		return {
			selectedId,
			editions,
			catalog: selected ? {
				id: selected.id,
				label: selected.label,
				languageLabel: selected.languageLabel,
				installed: selected.installed,
				version: selected.version,
				commit: selected.commit,
				updateAvailable: Boolean(this.updateStatus.get(selected.id)),
				error: selected.error,
				roots: selected.libraryRoots,
				count: selected.libraries.length,
				libraries: selected.libraries.map(library => ({
					name: library.name,
					displayName: library.displayName || libraries.displayName(library.name),
					summary: truncate(library.summary, 150),
					functions: library.functions.length,
					types: library.types.length,
					relativePath: library.relativePath,
					symbols: library.functions.map(entry => entry.name).concat(library.types.map(type => type.name)).slice(0, 80),
					search: library.searchText
				}))
			} : undefined,
			core: this.coreEditions
		};
	}

	/* ------------------------------------------------------------------ documents */

	uriFor(library, catalog) {
		const hash = crypto.createHash('sha1').update(`${catalog.id}|${catalog.commit || ''}|${library.name}`).digest('hex').slice(0, 8);
		return vscode.Uri.parse(`${SCHEME}:/${encodeURIComponent(catalog.id)}/${encodeURIComponent(library.name)}.md?${hash}`);
	}

	documentFor(uri) {
		const parts = uri.path.replace(/^\//, '').split('/');
		const editionId = decodeURIComponent(parts[0] || '');
		const name = decodeURIComponent(parts.slice(1).join('/')).replace(/\.md$/, '');
		let catalog = this.catalogFor(editionId);
		if (!catalog) {
			catalog = libraries.discoverEdition(this.context, libraries.editionById(editionId));
			this.catalogs = this.catalogs.filter(other => other.id !== catalog.id).concat([catalog]);
		}
		const library = libraries.findLibrary(catalog, name);
		if (!catalog || !library) {
			return [
				`# ${name}`,
				'',
				`This module is not in the ${catalog ? catalog.label : 'requested'} catalog any more. Use **Refresh** in the Libraries view to re-read the installed toolchain.`,
				''
			].join('\n');
		}
		return libraries.renderDocumentation(library, catalog);
	}

	/** Opens the generated page in an editor tab; repeated clicks reuse the same tab. */
	async open(name, editionId) {
		this.ensureDiscovered();
		const id = editionId || this.selectedId();
		const catalog = this.catalogFor(id) || libraries.discoverEdition(this.context, libraries.editionById(id));
		const library = libraries.findLibrary(catalog, name);
		if (!library) {
			vscode.window.showWarningMessage(`ASCENSION: ${name} is not part of ${catalog.label}.`);
			return;
		}
		const uri = this.uriFor(library, catalog);
		const label = `${name}.md`;
		// The Markdown preview names its tab "Preview <file>"; the plain document tab does not,
		// so both are recognised here before falling back to opening the source.
		const isOpen = () => vscode.window.tabGroups.all
			.some(group => group.tabs.some(tab => typeof tab.label === 'string' && tab.label.endsWith(label)));
		try {
			// The built-in Markdown preview renders the generated page as a readable document
			// in a normal editor tab; it reads the content through the provider above.
			await vscode.commands.executeCommand('markdown.showPreview', uri);
			await new Promise(resolve => setTimeout(resolve, 150));
			if (isOpen()) {
				return;
			}
		} catch {
			// Falls back to the generated Markdown source, still a native editor tab.
		}
		try {
			const document = await vscode.workspace.openTextDocument(uri);
			await vscode.window.showTextDocument(document, { preview: true });
		} catch (error) {
			vscode.window.showErrorMessage(`ASCENSION: could not open the documentation of ${name}: ${(error && error.message) || error}`);
		}
	}

	/* ------------------------------------------------------------------ webview */

	register() {
		return vscode.window.registerWebviewViewProvider('ascension.libraries.view', {
			resolveWebviewView: (webviewView) => {
				const view = new LibraryWebview(this, webviewView);
				this.views.add(view);
				view.update();
				webviewView.onDidDispose(() => this.views.delete(view));
			}
		}, { webviewOptions: { retainContextWhenHidden: true } });
	}

	dispose() {
		this.views.clear();
	}
}

class LibraryWebview {

	constructor(controller, webviewView) {
		this.controller = controller;
		this.view = webviewView;
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = this.html();
		webviewView.webview.onDidReceiveMessage(message => this.receive(message));
		webviewView.onDidChangeVisibility(() => {
			if (webviewView.visible) {
				this.update();
			}
		});
	}

	update() {
		try {
			this.view.webview.postMessage({ type: 'state', state: this.controller.state() });
		} catch {
			// the view was disposed between the discovery and the post
		}
	}

	receive(message) {
		if (!message || !message.type) {
			return;
		}
		if (message.type === 'ready') {
			this.update();
			return;
		}
		if (message.type === 'select' && message.id) {
			this.controller.select(message.id).then(() => this.update());
			return;
		}
		if (message.type === 'read' && message.name) {
			this.controller.open(message.name, message.editionId);
			return;
		}
		if (message.type === 'refresh') {
			this.controller.refresh();
			return;
		}
		if (message.type === 'install') {
			const edition = toolchains.editionById(message.id);
			if (edition) {
				vscode.commands.executeCommand('ascension.install', { edition }).then(() => this.controller.refresh());
			}
		}
	}

	html() {
		const nonce = crypto.randomBytes(16).toString('base64');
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
		--hover: var(--vscode-list-hoverBackground, rgba(143, 171, 212, 0.14));
	}
	* { box-sizing: border-box; }
	body {
		margin: 0;
		padding: 0;
		font-family: var(--vscode-font-family);
		font-size: var(--vscode-font-size, 13px);
		color: var(--vscode-foreground);
		background: var(--vscode-sideBar-background, transparent);
		overflow-x: hidden;
	}
	.header { padding: 8px 12px 6px; display: flex; flex-direction: column; gap: 6px; }
	select {
		width: 100%;
		font-family: inherit;
		font-size: 12px;
		color: var(--vscode-dropdown-foreground, var(--vscode-foreground));
		background: var(--vscode-dropdown-background, transparent);
		border: 1px solid var(--vscode-dropdown-border, var(--line));
		border-radius: 3px;
		padding: 3px 4px;
	}
	select:focus { outline: 1px solid var(--accent); outline-offset: -1px; }
	.status { display: flex; align-items: baseline; gap: 6px; font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; }
	.status .count { color: var(--vscode-foreground); font-weight: 600; flex: 0 0 auto; }
	.status .detail { overflow: hidden; text-overflow: ellipsis; }
	.badge {
		font-size: 10px;
		line-height: 15px;
		padding: 0 5px;
		border-radius: 7px;
		color: var(--vscode-badge-foreground, var(--vscode-foreground));
		background: var(--vscode-badge-background, rgba(143, 171, 212, 0.22));
	}
	.badge.update { background: var(--vscode-inputValidation-warningBackground, rgba(255, 200, 120, 0.18)); color: var(--vscode-foreground); }
	.search { padding: 0 12px 6px; }
	.search input {
		width: 100%;
		font-family: inherit;
		font-size: 12px;
		padding: 4px 6px;
		color: var(--vscode-input-foreground);
		background: var(--vscode-input-background);
		border: 1px solid var(--vscode-input-border, var(--line));
		border-radius: 3px;
	}
	.search input:focus { outline: 1px solid var(--accent); outline-offset: -1px; }
	.search input::placeholder { color: var(--vscode-input-placeholderForeground, var(--muted)); }
	.list { padding: 0 0 10px; }
	.item {
		padding: 5px 12px 6px;
		border-top: 1px solid transparent;
		cursor: pointer;
	}
	.item:hover { background: var(--hover); }
	.item + .item { border-top-color: color-mix(in srgb, var(--line) 45%, transparent); }
	.row { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
	.name {
		font-size: 12.5px;
		font-weight: 600;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.id {
		font-family: var(--vscode-editor-font-family, monospace);
		font-size: 10.5px;
		color: var(--muted);
		opacity: 0.9;
		flex: 0 1 auto;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.read {
		margin-left: auto;
		flex: 0 0 auto;
		font-size: 11px;
		color: var(--vscode-textLink-foreground, var(--accent));
		cursor: pointer;
		border-radius: 3px;
		padding: 0 3px;
	}
	.read:hover { text-decoration: underline; color: var(--vscode-textLink-activeForeground, var(--accent)); }
	.desc {
		margin-top: 1px;
		min-width: 0;
		word-break: break-word;
		font-size: 11.5px;
		line-height: 1.4;
		color: var(--muted);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.sub { margin-top: 2px; font-size: 10.5px; color: var(--muted); opacity: 0.85; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.message { padding: 8px 12px 12px; font-size: 12px; line-height: 1.5; color: var(--muted); }
	.message strong { color: var(--vscode-foreground); }
	.message .action {
		margin-top: 8px;
		font-family: inherit;
		font-size: 11.5px;
		padding: 3px 9px;
		border-radius: 3px;
		cursor: pointer;
		color: var(--vscode-button-secondaryForeground, #8FABD4);
		background: rgba(47, 74, 99, 0.9);
		border: 1px solid var(--line);
	}
	.message .action:hover { background: #3A5875; }
	.message .action:active { background: #2F4A63; }
	.message .action:focus { outline: 1px solid var(--accent); outline-offset: 1px; }
	h4 { margin: 0 0 3px; font-size: 12px; font-weight: 600; color: var(--vscode-foreground); }
	[hidden] { display: none !important; }
</style>
</head>
<body>
	<div class="header">
		<select id="edition" aria-label="Toolchain edition"></select>
		<div class="status"><span class="count" id="count"></span><span class="detail" id="detail"></span><span class="badge update" id="update" hidden>update available</span></div>
	</div>
	<div class="search"><input id="query" type="text" placeholder="Search by name or by what it does" spellcheck="false"></div>
	<div class="list" id="list"></div>
	<div class="message" id="message" hidden></div>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		const select = document.getElementById('edition');
		const count = document.getElementById('count');
		const detail = document.getElementById('detail');
		const updateBadge = document.getElementById('update');
		const query = document.getElementById('query');
		const list = document.getElementById('list');
		const message = document.getElementById('message');
		let state;

		const saved = vscode.getState() || {};
		query.value = saved.query || '';
		let queryTimer;
		query.addEventListener('input', () => {
			vscode.setState({ query: query.value });
			// Typing redraws the list once the keystroke settles, not once per character.
			clearTimeout(queryTimer);
			queryTimer = setTimeout(render, 60);
		});
		select.addEventListener('change', () => vscode.postMessage({ type: 'select', id: select.value }));

		function editionOption(edition) {
			const parts = [edition.label];
			if (!edition.supportsLibraries) {
				parts.push('no libraries');
			} else if (!edition.installed) {
				parts.push('not installed');
			} else {
				parts.push(edition.count + ' ' + (edition.count === 1 ? 'library' : 'libraries'));
			}
			if (edition.updateAvailable) {
				parts.push('update available');
			}
			return parts[0] + ' — ' + parts.slice(1).join(', ');
		}

		let editionsKey;
		function renderEditions() {
			// The options only change when an edition is installed, updated or selected.
			const key = state.editions.map(edition => editionOption(edition) + '#' + (edition.id === state.selectedId)).join('|');
			if (key === editionsKey) {
				return;
			}
			editionsKey = key;
			select.innerHTML = '';
			for (const edition of state.editions) {
				const option = document.createElement('option');
				option.value = edition.id;
				option.textContent = editionOption(edition);
				option.selected = edition.id === state.selectedId;
				select.appendChild(option);
			}
		}

		function emptyMessage() {
			const selected = state.catalog;
			const core = state.core.find(entry => entry.id === state.selectedId);
			if (core) {
				message.innerHTML =
					'<h4>' + core.languageLabel + ' Core Edition</h4>' +
					'Core Editions ship the compiler and the language only: they contain no package libraries. ' +
					'The libraries belong to <strong>' + core.foundationLabel + '</strong>. ' +
					'<button class="action" data-select="' + core.foundationId + '">Show ' + core.foundationLabel + '</button>';
				return;
			}
			if (!selected) {
				message.textContent = 'No Foundation catalog is available.';
				return;
			}
			if (!selected.installed) {
				message.innerHTML =
					'<h4>' + selected.label + ' is not installed</h4>' +
					'Its libraries are part of the toolchain, so they appear here once the edition is installed: ' +
					'the compiler is built from the repository that also contains <code>lib/</code>. ' +
					'<button class="action" data-install="' + selected.id + '">Install ' + selected.label + '</button>';
				return;
			}
			message.innerHTML = '<h4>' + selected.label + '</h4>' + (selected.error || 'No libraries were found.');
		}

		function render() {
			if (!state) {
				return;
			}
			renderEditions();
			const catalog = state.catalog;
			const core = state.core.find(entry => entry.id === state.selectedId);
			const term = query.value.trim().toLowerCase();
			const libraries = catalog ? catalog.libraries : [];

			if (core) {
				count.textContent = '0 libraries';
				detail.textContent = '· ' + core.label;
			} else if (catalog && catalog.installed) {
				count.textContent = catalog.count + (catalog.count === 1 ? ' library' : ' libraries');
				detail.textContent = catalog.version ? '· ' + catalog.version : '';
			} else if (catalog) {
				count.textContent = 'not installed';
				detail.textContent = '· ' + catalog.label;
			} else {
				count.textContent = '0 libraries';
				detail.textContent = '';
			}
			updateBadge.hidden = !(catalog && catalog.updateAvailable);

			const matches = libraries.filter(library => {
				if (!term) {
					return true;
				}
				return (library.name + ' ' + (library.search || library.summary || '')).toLowerCase().includes(term);
			});

			list.innerHTML = '';
			message.hidden = matches.length > 0;
			message.innerHTML = '';
			if (!matches.length) {
				emptyMessage();
				if (term && libraries.length) {
					message.innerHTML = '<h4>No match</h4>Nothing in ' + catalog.label + ' matches “' + query.value.replace(/[<>&]/g, '') + '”.';
				}
				return;
			}

			for (const library of matches) {
				const item = document.createElement('div');
				item.className = 'item';

				const row = document.createElement('div');
				row.className = 'row';
				const name = document.createElement('span');
				name.className = 'name';
				name.textContent = library.displayName || library.name;
				name.title = library.name;
				const id = document.createElement('span');
				id.className = 'id';
				id.textContent = library.name;
				const read = document.createElement('span');
				read.className = 'read';
				read.textContent = 'Read';
				read.title = 'Open the documentation of ' + (library.displayName || library.name) + ' (' + library.name + ')';
				read.addEventListener('click', event => {
					event.stopPropagation();
					vscode.postMessage({ type: 'read', name: library.name, editionId: catalog.id });
				});
				row.appendChild(name);
				row.appendChild(id);
				row.appendChild(read);
				item.appendChild(row);

				if (library.summary) {
					const description = document.createElement('div');
					description.className = 'desc';
					description.textContent = library.summary;
					item.appendChild(description);
				}

				const sub = document.createElement('div');
				sub.className = 'sub';
				const facts = [];
				if (library.functions) {
					facts.push(library.functions + (library.functions === 1 ? ' function' : ' functions'));
				}
				if (library.types) {
					facts.push(library.types + (library.types === 1 ? ' type' : ' types'));
				}
				sub.textContent = facts.join(' · ');
				item.appendChild(sub);

				if (term) {
					const symbol = (library.symbols || []).find(name => name.toLowerCase().includes(term));
					if (symbol && !(library.name + ' ' + (library.summary || '')).toLowerCase().includes(term)) {
						sub.textContent = 'match: ' + symbol + ' · ' + sub.textContent;
					}
				}

				item.addEventListener('click', () => vscode.postMessage({ type: 'read', name: library.name, editionId: catalog.id }));
				list.appendChild(item);
			}
		}

		message.addEventListener('click', event => {
			const target = event.target instanceof HTMLElement ? event.target.closest('button[data-select], button[data-install]') : null;
			if (!target) {
				return;
			}
			if (target.dataset.select) {
				vscode.postMessage({ type: 'select', id: target.dataset.select });
			} else if (target.dataset.install) {
				vscode.postMessage({ type: 'install', id: target.dataset.install });
			}
		});

		window.addEventListener('message', event => {
			if (event.data && event.data.type === 'state') {
				state = event.data.state;
				render();
			}
		});

		// The extension answers with the catalog as soon as the view is on screen.
		vscode.postMessage({ type: 'ready' });
	</script>
</body>
</html>`;
	}
}

module.exports = { LibraryController, SCHEME };
