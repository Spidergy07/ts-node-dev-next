# ts-node-dev-next

**A maintained fork of [ts-node-dev](https://github.com/wclr/ts-node-dev) 2.0.0 that keeps working with TypeScript 7 and node 26.**

ts-node-dev is written by [wclr](https://github.com/wclr) and builds on [node-dev](https://github.com/fgnass/node-dev) by Felix Gnass and Daniel Gasienica. This fork swaps the TypeScript engine underneath for [ts-node-next](https://github.com/Spidergy07/ts-node-next), the maintained ts-node fork that fixes [TypeStrong/ts-node#2174](https://github.com/TypeStrong/ts-node/issues/2174). The upstream documentation follows the fork notes; read `ts-node-dev` there as `ts-node-dev-next`.

## Why

ts-node-dev 2.0.0 depends on ts-node 10. With `typescript@7.0.2` installed, it prints its banner and then crashes before starting your app (node 26.13.1):

```
[INFO] 23:39:21 ts-node-dev ver. 2.0.0 (using ts-node ver. 10.9.2, typescript ver. 7.0.2)
.../node_modules/ts-node/dist/configuration.js:91
    const { fileExists = ts.sys.fileExists, readFile = ts.sys.readFile, skipProject = index_1.DEFAULTS.skipProject, project = index_1.DEFAULTS.project, tsTrace = index_1.DEFAULTS.tsTrace, } = rawApiOptions;
                                ^

TypeError: Cannot read properties of undefined (reading 'fileExists')
    at readConfig (.../node_modules/ts-node/dist/configuration.js:91:33)
    at findAndReadConfig (.../node_modules/ts-node/dist/configuration.js:50:84)
    at create (.../node_modules/ts-node/dist/index.js:146:69)
    at Object.register (.../node_modules/ts-node/dist/index.js:127:19)
    at registerTsNode (.../node_modules/ts-node-dev/lib/compiler.js:174:16)
```

TypeScript 7 is the native compiler and its `typescript` package has no JavaScript API. ts-node-next detects that and type-checks with the TypeScript 6 API instead, which it ships with. The startup line says so:

```
[INFO] ts-node-dev-next ver. 2.1.0 (using ts-node-next ver. 10.10.0, typescript ver. 7.0.2, compiling with the TypeScript 6.0.3 API)
```

## What changed from ts-node-dev 2.0.0

* Uses `ts-node-next` instead of `ts-node`, so TypeScript 5, 6 and 7 all work. With TypeScript 7 the type-check runs on the TypeScript 6 API (see the [ts-node-next limitations](https://github.com/Spidergy07/ts-node-next#known-limitations)).
* The startup line reports the TypeScript version your project has and, under TypeScript 7, which API compiles your code.
* Built for node 20+ (`engines: >=20`), tested on node 20, 22, 24 and 26.
* `--compile-timeout` works again (the option never reached the child process in 2.0.0).
* Dropped `rimraf` and `mkdirp` in favour of `fs.rmSync` and `fs.mkdirSync`.

## Install and migrate

```sh
npm i -D ts-node-dev-next
```

Replace the command in your scripts:

| ts-node-dev | ts-node-dev-next |
| --- | --- |
| `ts-node-dev` | `ts-node-dev-next` |
| `tsnd` | `tsnd-next` |

```json
{
  "scripts": {
    "dev": "ts-node-dev-next --respawn --transpile-only src/server.ts"
  }
}
```

All flags are unchanged. Remove `ts-node-dev` from your devDependencies when you switch; ts-node-dev-next does not need it.

You can also keep the package name with an alias, `npm i -D ts-node-dev@npm:ts-node-dev-next`. The commands are still `ts-node-dev-next` and `tsnd-next`.

### Why new command names

ts-node-dev-next does not install `ts-node-dev` or `tsnd`. If both packages end up in one project (for example during a migration, or through another tool), npm links whichever declares the bin last, without a warning. With separate names each command always runs the package you expect.

## Requirements

* node 20 or newer
* `typescript` 5.x, 6.x or 7.x in your project. It is an optional peer dependency: without it, ts-node-next compiles with its bundled TypeScript 6.
* TypeScript 6 and 7 default `types` to `[]`, so add `"types": ["node"]` to tsconfig.json if your code uses node globals such as `process` or `console` (the same change `tsc` itself needs).

## Known limitations

* Like ts-node-dev 2.0.0, it restarts CommonJS programs. Projects with `"type": "module"` are not supported; use `node --watch --import ts-node-next/register/esm` for those.
* `--compiler ttypescript` and TypeScript transformer plugins need the JavaScript compiler API, so they work with TypeScript 5 and 6 but not 7.
* With npm 12 on macOS, `npm install` lists `fsevents` (an optional dependency of chokidar 3) as having its install script blocked. It ships a prebuilt binary and works without the script; `npm install-scripts deny fsevents` silences the notice. chokidar 3 is kept because chokidar 4 dropped the glob patterns that `--watch` accepts.

## Tests

`npm test` builds, type-checks, runs the upstream test suite (`test/tsnd.test.js`, ported from mocha to `node:test`) and then `test/e2e.test.mjs`. The end-to-end test packs the repo, installs the tarball with ts-node-next and each TypeScript version in `TS_VERSIONS` (default `5,6,7.0.2`) into a fresh project outside the repo, starts a `.ts` HTTP server, edits a file, and checks the server restarts with the new code. It also checks type errors are reported, the server comes back once the error is fixed, and `--transpile-only` runs code with type errors.

Until ts-node-next is published, install it from a tarball first:

```sh
# in a ts-node-next checkout
npm ci && npm run build && npm pack --ignore-scripts
# here
npm install --no-save ../ts-node-next/ts-node-next-10.10.0.tgz
TS_NODE_NEXT_TARBALL=../ts-node-next/ts-node-next-10.10.0.tgz npm test
```

Removed upstream tests: `-r esm` (the `esm` package does not load on node 20+) and the two custom-transformer tests (they need `ttypescript`, which does not work with TypeScript 5+). The `resolveJsonModule` test no longer uses `ttypescript`. "should fail if not using --dir or --script-mode" is skipped on TypeScript 6+, which deprecated `esModuleInterop: false` and always allows the default import that test expects to fail.

---

# Upstream documentation (ts-node-dev 2.0.0)

> Tweaked version of [node-dev](https://github.com/fgnass/node-dev) that uses [ts-node](https://github.com/TypeStrong/ts-node) under the hood.

It restarts target node process when any of required files changes (as standard `node-dev`) but shares [Typescript](https://github.com/Microsoft/TypeScript/) compilation process between restarts. This significantly increases speed of restarting comparing to `node-dev -r ts-node/register ...`, `nodemon -x ts-node ...` variations because there is no need to instantiate `ts-node` compilation each time.

## Install

![npm (scoped)](https://img.shields.io/npm/v/ts-node-dev.svg?maxAge=86400) [![Build Status](https://travis-ci.com/wclr/ts-node-dev.svg?branch=master)](https://travis-ci.com/wclr/ts-node-dev)

```
yarn add ts-node-dev --dev
```

```
npm i ts-node-dev --save-dev
```

## Usage

```
ts-node-dev [node-dev|ts-node flags] [ts-node-dev flags] [node cli flags] [--] [script] [script arguments]
```

So you just combine [node-dev](https://github.com/fgnass/node-dev) and [ts-node](https://github.com/TypeStrong/ts-node) options (see docs of those packages):

```
ts-node-dev --respawn --transpile-only server.ts
```

There is also short alias `tsnd` for running `ts-node-dev`:

```
tsnd --respawn server.ts
```

Look up flags and options can be used [in ts-node's docs](https://github.com/TypeStrong/ts-node#cli-and-programmatic-options).

**Also there are additional options specific to `ts-node-dev`:**

* `--ignore-watch` - (default: []) - files/folders to be [ignored by `node-dev`](https://github.com/fgnass/node-dev#ignore-paths). **But this behaviour is enhanced:** it also supports regular expression in the ignore strings and will check absolute paths of required files for match.

* `--deps` - Also watch `node_modules`; by default watching is turned off

* `--debug` - Some additional [DEBUG] output
* `--quiet` - Silent [INFO] messages
* `--interval` - Polling interval (ms) - DOESN'T WORK CURRENTLY
* `--debounce` - Debounce file change events (ms, non-polling mode)
* `--clear` (`--cls`) - Will clear screen on restart
* `--watch` - Explicitly add arbitrary files or folders to watch and restart on change (list separated by commas, [chokidar](https://github.com/paulmillr/chokidar) patterns)
* `--exit-child` - Adds 'SIGTERM' exit handler in a child process.
* `--rs` - Allow to restart with "rs" line entered in stdio, disabled by default.
* `--notify` - to display desktop-notifications (Notifications are only displayed if `node-notifier` is installed).
* `--cache-directory` - tmp dir which is used to keep the compiled sources (by default os tmp directory is used)

If you need to detect that you are running with `ts-node-dev`, check if `process.env.TS_NODE_DEV` is set.


**Points of notice:**

- If you want desktop-notifications you should install `node-notifier` package and use `--notify` flag.

- Especially for large code bases always consider running with `--transpile-only` flag which is normal for dev workflow and will speed up things greatly. Note, that `ts-node-dev` will not put watch handlers on TS files that contain only types/interfaces (used only for type checking) - this is current limitation by design.

- `--ignore-watch` will NOT affect files ignored by TS compilation. Use `--ignore` option (or `TS_NODE_IGNORE` env variable) to pass **RegExp strings** for filtering files that should not be compiled, by default `/node_modules/` are ignored.

- Unknown flags (`node` cli flags are considered to be so) are treated like string value flags by default. The right solution to avoid ambiguity is to separate script name from option flags with `--`, for example:

  ```
  ts-node-dev --inspect -- my-script.ts
  ```

- The good thing is that `ts-node-dev` watches used `tsconfig.json` file, and will reinitialize compilation on its change, but you have to restart the process manually when you update used version of `typescript` or make any other changes that may effect compilation results.

## Issues

If you have an issue, please create one. But, before:
- try to check if there exits alike issues.
- try to run your code with just [ts-node](https://github.com/TypeStrong/ts-node)
- try to run your code with `--files` option enabled ([see ts-node docs](https://github.com/TypeStrong/ts-node#help-my-types-are-missing))
- try to run it with `--debug` flag and see the output
- try to make create repro example

## Versioning

Currently versioning is not stable and it is still treated as pre-release. You might expect some options API changes. If you want to avoid unexpected problems it is recommended to fixate the installed version and update only in case of issues, you may consult [CHANGELOG](CHANGELOG.md) for updates.

## License

MIT.
