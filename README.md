# ASCENSION IDE

ASCENSION IDE is a build of [Code - OSS](https://github.com/microsoft/vscode) for the ASCENSION
language family. It adds the two ASCENSION languages, the four toolchain editions, Run / Build /
Debug with compiler diagnostics, a Libraries view for the package libraries, and a midnight-blue
theme. Everything else — editor, explorer, settings, search, keybindings, extensions — is upstream
Code - OSS and behaves the way it does upstream.

## Requirements

- Linux x64 (the packaged build is `VSCode-linux-x64`).
- Node.js 20 or newer and the build dependencies of Code - OSS. On Debian/Ubuntu:
  `sudo apt install -y libxkbfile-dev libx11-dev pkg-config`
- For the toolchains: `cargo` (Rust) on `PATH`, and `git` to fetch them. Debug additionally uses
  `gdb`, and the -A debug backend links with `cc`.
- The packages in `node_modules`. If you build in a container, run the app with `--no-sandbox` and
  `--disable-gpu`.

## Build and run

From source, the usual Code - OSS workflow:

```bash
npm install
npm run compile        # or: npm run watch
./scripts/code.sh
```

To produce the packaged application:

```bash
./node_modules/.bin/gulp compile
rm -rf out-build && cp -a out out-build
date -u +"%Y-%m-%dT%H:%M:%S.000Z" > out-build/date
./node_modules/.bin/gulp bundle-vscode
./node_modules/.bin/gulp compile-extensions-build
./node_modules/.bin/gulp vscode-linux-x64-ci
```

The result is `../VSCode-linux-x64/ascension-ide`. `npx gulp vscode-linux-x64` (without `-ci`)
builds the same thing with minification and source maps.

## The four toolchains

There are two languages, and each language has a Core and a Foundation edition. The editions are
separate repositories, installed and built by the IDE itself; nothing is bundled.

| Edition | Language | File extension | Repository |
| --- | --- | --- | --- |
| +A Core | +A | `.pa` | [A-Core-Edition](https://github.com/ardis-star/A-Core-Edition) |
| +A Foundation | +A | `.pa` | [A-Foundation-Edition](https://github.com/ardis-star/A-Foundation-Edition) |
| -A Core | -A | `.ma` | [-A-Core-Edition](https://github.com/ardis-star/-A-Core-Edition) |
| -A Foundation | -A | `.ma` | [-A-Foundation-Edition](https://github.com/ardis-star/-A-Foundation-Edition) |

- **Core** ships the compiler and the language only.
- **Foundation** ships the same compiler plus the package libraries: `lib/make/*.ma` for -A and
  `rust/src/stdlib/*.pa` for +A.

Each edition is cloned into the extension's global storage
(`<user data>/User/globalStorage/ascension.ascension/toolchains/<edition id>/`), built with
`cargo build --release`, and the resulting binary is kept in `bin/` next to the clone in `source/`.
The clone is also what the Libraries view reads, so library documentation always matches the
installed compiler.

One edition per language is active at a time. Choose it in the Language Manager, or with the
`ascension.plusA.edition` and `ascension.minusA.edition` settings (`core` or `foundation`).
A language with no installed edition asks for one the first time Run, Build or Debug is used.

## Languages

- `.pa` (+A) and `.ma` (-A) get syntax highlighting from the bundled TextMate grammars.
- Run, Build and Debug appear in the editor title bar and in the Command Palette, and compile the
  file that is active in the editor (saving it first if needed).
- Compiler errors are parsed into Problems, so they appear as squiggles and in the Problems view.
  Diagnostics come from running a compile; editing a file does not validate it by itself.
- Debug runs the built program under `gdb` in batch mode and reports registers and a backtrace.
  Neither toolchain emits source-level debug information, so this is a machine-level session and
  is described as such; there is no source stepping.

## Terminal and the Explicit tab

The bottom panel has two ASCENSION terminals:

- **ASCENSION** shows the program's own output and nothing else. If a compile fails, the compiler's
  error messages appear here, because that is what the user needs to read.
- **Explicit** records the operation: Run, Build or Debug, the edition and its version, the source
  file, the compiler in use, the exact command line and working folder, the exit code, and the
  duration. Debug sessions and their `gdb` transcript are here too.

A run opens the clean terminal; a build or a debug session opens Explicit, since a build has no
program output of its own. Both tabs stay available and can be reopened from the Terminal panel.

## Libraries view

The Libraries view lists the package libraries of the installed Foundation editions. The catalog is
read from the toolchain source tree rather than shipped with the IDE, which is why a Core edition
shows an explanation and a link to its Foundation counterpart, and an edition that is not installed
shows an install action.

- The selector chooses the edition; the search field matches module names, function names and the
  text of the module headers. Module names keep their real form, so `make.` and `std.` prefixes can
  be searched.
- Names are shown without the family prefix — `make.gui` appears as **Gui** — and the real module
  name is shown next to it.
- Selecting a library, or **Read**, opens its documentation in a Markdown preview tab. Pages are
  generated from the module source: the header text, the declared functions and types with their
  signatures, the documented notes, and the usage example when the module header contains one.
  Nothing is written that the module does not state.
- **Refresh** re-reads the installed toolchains. Updating an edition refreshes the view as well.

## Language Manager

The ASCENSION activity bar has two views:

- **Language Manager** lists the four editions with their installed version and available update,
  and offers Install, Update and Select.
- **Libraries**, described above.

Updates are checked in the background (`ascension.autoUpdate`, on by default) and can be triggered
with the **ASCENSION: Refresh** command. Installing an edition selects it automatically when nothing
else is installed for that language.

## Theme

ASCENSION Midnight is the default theme: a midnight-blue palette with a single accent, no gradients,
no glow, and the same colours in the title bar, sidebar, panel and editor. The upstream light and
dark themes remain available under *Preferences: Color Theme*.

## Repository layout

- `extensions/ascension/` — the language, toolchain, terminal and library support described above.
- `extensions/theme-defaults/themes/ascension_midnight.json` — the theme.
- `extensions/ascension/syntaxes/` — the +A and -A grammars.
- `src/` — Code - OSS with the ASCENSION branding, menus, activity bar and panel changes.

## Upstream and licensing

The editor is Code - OSS. Its source, documentation, contributing guide and issue tracker are at
[microsoft/vscode](https://github.com/microsoft/vscode); the build and development instructions in
that project apply here unchanged. Code - OSS is MIT licensed: see [LICENSE.txt](LICENSE.txt) and
[ThirdPartyNotices.txt](ThirdPartyNotices.txt). The ASCENSION languages and toolchains are separate
projects, published in the repositories listed above.
