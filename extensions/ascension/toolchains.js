/*---------------------------------------------------------------------------------------------
 *  ASCENSION IDE
 *  The four ASCENSION toolchains: where they come from, how they are built and
 *  how new versions are discovered.
 *
 *  Based on Code - OSS (https://github.com/microsoft/vscode), Copyright (c) Microsoft
 *  Corporation, licensed under the MIT License. See LICENSE.txt in the Code - OSS root.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const fs = require('fs');
const path = require('path');

const { exec, findExecutable, readTextFile, writeTextFile } = require('./util');

/**
 * The four editions. Every path below is taken from the repository itself:
 *
 *   +A: cargo workspace in `rust/`, binaries `plus-a`/`aa`, `+a` is a symlink to `plus-a`.
 *   -A: cargo workspace at the root, member `minus-a`, binary `minus-a`.
 */
const EDITIONS = [
	{
		id: 'plus-a-core',
		language: 'plus-a',
		languageLabel: '+A',
		edition: 'core',
		editionLabel: 'Core',
		label: '+A Core Edition',
		repo: 'https://github.com/ardis-star/A-Core-Edition',
		binary: 'plus-a',
		sourceExtension: '.pa',
		build: {
			manifest: 'rust/Cargo.toml',
			args: ['build', '--release', '--manifest-path', 'rust/Cargo.toml'],
			artifact: path.join('rust', 'target', 'release', 'plus-a'),
			versionFile: 'rust/Cargo.toml'
		}
	},
	{
		id: 'plus-a-foundation',
		language: 'plus-a',
		languageLabel: '+A',
		edition: 'foundation',
		editionLabel: 'Foundation',
		label: '+A Foundation Edition',
		repo: 'https://github.com/ardis-star/A-Foundation-Edition',
		binary: 'plus-a',
		sourceExtension: '.pa',
		build: {
			manifest: 'rust/Cargo.toml',
			args: ['build', '--release', '--manifest-path', 'rust/Cargo.toml'],
			artifact: path.join('rust', 'target', 'release', 'plus-a'),
			versionFile: 'rust/Cargo.toml'
		}
	},
	{
		id: 'minus-a-core',
		language: 'minus-a',
		languageLabel: '-A',
		edition: 'core',
		editionLabel: 'Core',
		label: '-A Core Edition',
		repo: 'https://github.com/ardis-star/-A-Core-Edition',
		binary: 'minus-a',
		sourceExtension: '.ma',
		build: {
			manifest: 'Cargo.toml',
			args: ['build', '--release', '--manifest-path', 'Cargo.toml', '--package', 'minus-a'],
			artifact: path.join('target', 'release', 'minus-a'),
			versionFile: path.join('minus-a', 'Cargo.toml')
		}
	},
	{
		id: 'minus-a-foundation',
		language: 'minus-a',
		languageLabel: '-A',
		edition: 'foundation',
		editionLabel: 'Foundation',
		label: '-A Foundation Edition',
		repo: 'https://github.com/ardis-star/-A-Foundation-Edition',
		binary: 'minus-a',
		sourceExtension: '.ma',
		build: {
			manifest: 'Cargo.toml',
			args: ['build', '--release', '--manifest-path', 'Cargo.toml', '--package', 'minus-a'],
			artifact: path.join('target', 'release', 'minus-a'),
			versionFile: path.join('minus-a', 'Cargo.toml')
		}
	}
];

function editionById(id) {
	return EDITIONS.find(edition => edition.id === id);
}

function editionsForLanguage(language) {
	return EDITIONS.filter(edition => edition.language === language);
}

/**
 * Application-managed installation directories. Everything lives in the
 * extension's global storage, so no administrator rights are needed and the
 * system PATH is never touched.
 */
function editionDirs(context, edition) {
	const root = path.join(context.globalStorageUri.fsPath, 'toolchains', edition.id);
	return {
		root,
		source: path.join(root, 'source'),
		bin: path.join(root, 'bin'),
		state: path.join(root, 'state.json')
	};
}

function readState(context, edition) {
	const raw = readTextFile(editionDirs(context, edition).state);
	if (!raw) {
		return undefined;
	}
	let state;
	try {
		state = JSON.parse(raw);
	} catch {
		return undefined;
	}
	const binary = path.join(editionDirs(context, edition).bin, edition.binary);
	if (!fs.existsSync(binary)) {
		// The record survived but the compiler did not; treat it as not installed.
		return undefined;
	}
	state.binary = binary;
	return state;
}

function binaryPath(context, edition) {
	const state = readState(context, edition);
	return state ? state.binary : undefined;
}

function parseSemver(text) {
	const match = /(\d+)\.(\d+)\.(\d+)/.exec(text || '');
	return match ? { major: +match[1], minor: +match[2], patch: +match[3] } : undefined;
}

function compareSemver(a, b) {
	if (!a || !b) {
		return 0;
	}
	if (a.major !== b.major) {
		return a.major - b.major;
	}
	if (a.minor !== b.minor) {
		return a.minor - b.minor;
	}
	return a.patch - b.patch;
}

/** Read the crate version out of a Cargo.toml, used when a repository has no tags. */
function manifestVersion(sourceRoot, versionFile) {
	const contents = readTextFile(path.join(sourceRoot, versionFile));
	if (!contents) {
		return undefined;
	}
	const packageSection = contents.split(/^\s*\[/m);
	for (const section of packageSection) {
		if (section.startsWith('package]')) {
			const match = /^\s*version\s*=\s*"([^"]+)"/m.exec(section);
			if (match) {
				return match[1];
			}
		}
	}
	const match = /^\s*version\s*=\s*"([^"]+)"/m.exec(contents);
	return match ? match[1] : undefined;
}

async function git(args, options) {
	const git = findExecutable('git');
	if (!git) {
		throw new ToolchainError('git-missing',
			'Git is required to download the ASCENSION toolchains, and it was not found on this system.');
	}
	return exec(git, args, options);
}

class ToolchainError extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'ToolchainError';
		this.code = code;
	}
}

/**
 * Discover what the repository publishes, without cloning it:
 *
 *  * `git ls-remote --tags --heads <repo>` gives every tag and branch head.
 *  * `git ls-remote --symref <repo> HEAD` gives the default branch name.
 *
 * No GitHub REST API and no authentication are involved.
 */
async function discover(edition) {
	const tagsAndHeads = await git(['ls-remote', '--tags', '--heads', edition.repo]);
	if (tagsAndHeads.code !== 0) {
		throw new ToolchainError('discovery-failed',
			`Could not reach ${edition.repo}: ${firstLine(tagsAndHeads.stderr) || `git exited with ${tagsAndHeads.code}`}`);
	}

	let branch;
	const symref = await git(['ls-remote', '--symref', edition.repo, 'HEAD']);
	if (symref.code === 0) {
		const match = /^ref:\s+refs\/heads\/(\S+)\s+HEAD/m.exec(symref.stdout);
		if (match) {
			branch = match[1];
		}
	}

	const heads = new Map();
	const tags = new Map();
	const peeled = new Map();
	for (const line of tagsAndHeads.stdout.split('\n')) {
		const match = /^([0-9a-f]{7,40})\t(.+)$/.exec(line.trim());
		if (!match) {
			continue;
		}
		const sha = match[1];
		const ref = match[2];
		if (ref.startsWith('refs/heads/')) {
			heads.set(ref.slice('refs/heads/'.length), sha);
		} else if (ref.startsWith('refs/tags/')) {
			const name = ref.slice('refs/tags/'.length);
			if (name.endsWith('^{}')) {
				peeled.set(name.slice(0, -3), sha);
			} else {
				tags.set(name, sha);
			}
		}
	}

	const chosenBranch = branch
		|| (heads.has('main') ? 'main' : heads.has('master') ? 'master' : Array.from(heads.keys()).sort()[0]);
	const commit = chosenBranch ? heads.get(chosenBranch) : undefined;

	let latestTag;
	for (const name of tags.keys()) {
		const version = parseSemver(name);
		if (!version) {
			continue;
		}
		if (!latestTag || compareSemver(version, latestTag.version) > 0) {
			latestTag = { name, version, commit: peeled.get(name) || tags.get(name) };
		}
	}

	return { branch: chosenBranch, commit, tag: latestTag ? latestTag.name : undefined, tagVersion: latestTag ? latestTag.version : undefined };
}

function firstLine(text) {
	return (text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)[0] || '';
}

/**
 * Decide whether an installed edition is behind the repository.
 *
 *  * A newer version tag is an update.
 *  * Without tags (or when the tags do not move), a different default-branch
 *    commit is an update - that is how a repository without releases publishes.
 */
function updateStatus(state, remote) {
	if (!state) {
		return { updateAvailable: false, installed: false };
	}
	const installedTagVersion = parseSemver(state.tag);
	if (remote.tagVersion && (!installedTagVersion || compareSemver(remote.tagVersion, installedTagVersion) > 0)) {
		return { updateAvailable: true, installed: true, reason: `new tag ${remote.tag}` };
	}
	if (remote.commit && state.commit && remote.commit !== state.commit) {
		return { updateAvailable: true, installed: true, reason: 'new commits on ' + (remote.branch || 'the default branch') };
	}
	return { updateAvailable: false, installed: true };
}

/**
 * Install one edition, independently of the other three.
 *
 * Steps: fetch the repository, build it with cargo, verify that the built
 * compiler runs, then replace the previous binary. A failure at any point
 * leaves the previous working compiler untouched.
 */
async function install(context, edition, hooks) {
	hooks = hooks || {};
	const report = hooks.report || (() => { });
	const dirs = editionDirs(context, edition);
	fs.mkdirSync(dirs.bin, { recursive: true });

	// 1. Source
	if (!fs.existsSync(path.join(dirs.source, '.git'))) {
		report(`Cloning ${edition.repo}`);
		fs.mkdirSync(dirs.source, { recursive: true });
		const clone = await git(['clone', '--depth', '1', '--single-branch', edition.repo, dirs.source], {
			onOutput: hooks.output,
			token: hooks.token
		});
		if (clone.code !== 0) {
			throw new ToolchainError('clone-failed',
				`Could not download ${edition.repo}. ${firstLine(clone.stderr)}`);
		}
	} else {
		report(`Fetching ${edition.repo}`);
		const fetch = await git(['-C', dirs.source, 'fetch', '--depth', '1', 'origin', 'HEAD'], {
			onOutput: hooks.output,
			token: hooks.token
		});
		if (fetch.code !== 0) {
			throw new ToolchainError('fetch-failed',
				`Could not update ${edition.repo}. ${firstLine(fetch.stderr)}`);
		}
		const reset = await git(['-C', dirs.source, 'reset', '--hard', 'FETCH_HEAD'], { onOutput: hooks.output });
		if (reset.code !== 0) {
			throw new ToolchainError('fetch-failed',
				`Could not check out the latest source of ${edition.label}. ${firstLine(reset.stderr)}`);
		}
	}
	if (hooks.token && hooks.token.isCancellationRequested) {
		throw new ToolchainError('cancelled', 'Cancelled.');
	}

	// 2. Build
	const cargo = findExecutable('cargo');
	if (!cargo) {
		throw new ToolchainError('cargo-missing',
			`Building the ${edition.label} requires the Rust toolchain (cargo), which was not found. ` +
			'Install Rust from https://rustup.rs and try again.');
	}
	report(`Building ${edition.label} with cargo`);
	const build = await exec(cargo, edition.build.args, {
		cwd: dirs.source,
		env: { CARGO_TERM_COLOR: 'never', CARGO_NET_RETRY: '2' },
		onOutput: hooks.output,
		token: hooks.token
	});
	if (build.code !== 0) {
		throw new ToolchainError('build-failed',
			`Building the ${edition.label} failed (cargo exited with ${build.code}). The previous compiler, if any, was kept.`);
	}

	const artifact = path.join(dirs.source, edition.build.artifact);
	if (!fs.existsSync(artifact)) {
		throw new ToolchainError('build-failed',
			`The ${edition.label} build finished but ${edition.build.artifact} was not produced.`);
	}

	// 3. Verify before touching the installed compiler
	report(`Verifying the ${edition.label} compiler`);
	const staged = path.join(dirs.bin, edition.binary + '.new');
	fs.copyFileSync(artifact, staged);
	fs.chmodSync(staged, 0o755);
	const verification = await exec(staged, ['--version']);
	const versionText = (verification.stdout || '').trim() || (verification.stderr || '').trim();
	if (verification.code !== 0) {
		try {
			fs.unlinkSync(staged);
		} catch {
			// nothing to clean up
		}
		throw new ToolchainError('verify-failed',
			`The built ${edition.label} compiler did not run ("${versionText || 'no output'}"). The previous compiler, if any, was kept.`);
	}

	// 4. Replace safely
	const target = path.join(dirs.bin, edition.binary);
	if (fs.existsSync(target)) {
		try {
			fs.renameSync(target, target + '.previous');
		} catch {
			// A stale backup is not a reason to fail the update.
		}
	}
	fs.renameSync(staged, target);

	const head = await git(['-C', dirs.source, 'rev-parse', 'HEAD']);
	const tagResult = await git(['-C', dirs.source, 'describe', '--tags', '--abbrev=0']);
	const version = parseSemver(versionText) ? /(\d+\.\d+\.\d+)/.exec(versionText)[1] : manifestVersion(dirs.source, edition.build.versionFile);

	const state = {
		edition: edition.id,
		version: version || 'unknown',
		compilerVersion: versionText.split(/\r?\n/)[0],
		commit: head.code === 0 ? head.stdout.trim() : undefined,
		tag: tagResult.code === 0 ? tagResult.stdout.trim() : undefined,
		installedAt: new Date().toISOString()
	};
	writeTextFile(dirs.state, JSON.stringify(state, null, '\t') + '\n');
	state.binary = target;
	return state;
}

module.exports = {
	EDITIONS,
	ToolchainError,
	editionById,
	editionsForLanguage,
	editionDirs,
	readState,
	binaryPath,
	discover,
	updateStatus,
	install,
	parseSemver,
	compareSemver,
	manifestVersion
};
