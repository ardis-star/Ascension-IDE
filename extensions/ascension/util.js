/*---------------------------------------------------------------------------------------------
 *  ASCENSION IDE
 *  Process helpers for the ASCENSION extension.
 *
 *  Based on Code - OSS (https://github.com/microsoft/vscode), Copyright (c) Microsoft
 *  Corporation, licensed under the MIT License. See LICENSE.txt in the Code - OSS root.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Look a program up on PATH (plus a few well known locations), the same way a shell
 * would. Used for `git`, `cargo`, `cc` and `gdb`, which are not part of the
 * application.
 */
function findExecutable(name, extraDirectories) {
	if (!name) {
		return undefined;
	}
	const directories = [];
	if (process.env.PATH) {
		directories.push(...process.env.PATH.split(path.delimiter).filter(Boolean));
	}
	directories.push(
		path.join(os.homedir(), '.cargo', 'bin'),
		path.join(os.homedir(), '.local', 'bin'),
		'/usr/local/bin',
		'/usr/bin',
		'/bin',
		'/opt/cargo/bin'
	);
	for (const directory of extraDirectories || []) {
		directories.push(directory);
	}
	const extensions = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
	for (const directory of directories) {
		for (const extension of extensions) {
			const candidate = path.join(directory, name + extension);
			try {
				fs.accessSync(candidate, fs.constants.X_OK);
				return candidate;
			} catch {
				// not here
			}
		}
	}
	return undefined;
}

/**
 * Run a program and collect its output.
 *
 * Never throws for a non-zero exit status or a missing executable: the caller
 * decides what the failure means. `options.onOutput` streams both channels as
 * they are produced.
 */
function exec(command, args, options) {
	options = options || {};
	return new Promise(resolve => {
		const env = Object.assign({}, process.env, options.env || {});
		let child;
		try {
			child = cp.spawn(command, args, {
				cwd: options.cwd,
				env,
				stdio: ['ignore', 'pipe', 'pipe']
			});
		} catch (error) {
			resolve({ code: -1, stdout: '', stderr: String(error && error.message || error), spawnError: true });
			return;
		}

		let stdout = '';
		let stderr = '';
		let settled = false;
		const finish = result => {
			if (!settled) {
				settled = true;
				resolve(result);
			}
		};

		child.stdout.on('data', chunk => {
			const text = chunk.toString();
			stdout += text;
			if (options.onOutput) {
				options.onOutput(text);
			}
		});
		child.stderr.on('data', chunk => {
			const text = chunk.toString();
			stderr += text;
			if (options.onOutput) {
				options.onOutput(text);
			}
		});
		child.on('error', error => {
			finish({
				code: -1,
				stdout,
				stderr: stderr + (error && error.code === 'ENOENT'
					? `\n'${command}' was not found.\n`
					: '\n' + String(error && error.message || error) + '\n'),
				spawnError: true
			});
		});
		child.on('close', code => finish({ code, stdout, stderr }));

		if (options.token) {
			options.token.onCancellationRequested(() => {
				try {
					child.kill();
				} catch {
					// already gone
				}
			});
		}
	});
}

/** Run a program and report whether it could be started at all. */
async function probe(command, args) {
	const result = await exec(command, args || ['--version']);
	return result.code === 0 ? result : undefined;
}

function readTextFile(file) {
	try {
		return fs.readFileSync(file, 'utf8');
	} catch {
		return undefined;
	}
}

function writeTextFile(file, contents) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const temporary = file + '.tmp';
	fs.writeFileSync(temporary, contents);
	fs.renameSync(temporary, file);
}

module.exports = { findExecutable, exec, probe, readTextFile, writeTextFile };
