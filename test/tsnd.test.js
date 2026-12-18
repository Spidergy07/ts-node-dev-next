// Port of the upstream mocha suite (test/tsnd.test.ts in wclr/ts-node-dev) to
// node:test, so the test run needs no extra dev dependencies.
//
// Removed upstream tests, and why:
// - "should handle -r esm option": the `esm` package does not load on node 20+.
// - "should allow to use custom TS transformers" and "It allows to use custom
//   TS Transformers": both need `ttypescript`, which does not work with
//   TypeScript 5 or later, and TypeScript 7 has no transformer API.
// - "should handle resolveJsonModule option" used `--compiler ttypescript`;
//   it is kept below with the default compiler.
const { describe, it, before, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { spawnTsNodeDev, scriptsDir, tmpDir, killAll } = require('./spawn')

const tsMajor = Number(
  require(require.resolve('typescript/package.json', { paths: [join(__dirname, '..')] })).version.split('.')[0]
)



const replaceText = (script, pattern, replace) => {
  const textFile = join(scriptsDir, script)
  const text = fs.readFileSync(textFile, 'utf-8')
  fs.writeFileSync(textFile, text.replace(pattern, replace))
}

const writeFile = (script, text) => {
  fs.writeFileSync(join(scriptsDir, script), text)
}

const removeFile = (script) => {
  fs.rmSync(join(scriptsDir, script), { force: true })
}

const touch = (file) => {
  const now = new Date()
  fs.utimesSync(file, now, now)
}

before(() => {
  fs.mkdirSync(tmpDir, { recursive: true })
  fs.rmSync(scriptsDir, { recursive: true, force: true })
  fs.cpSync(join(__dirname, 'fixture'), scriptsDir, { recursive: true })
})

// A failed or timed out test must not leave a watcher running.
afterEach(() => killAll())

describe('ts-node-dev-next', () => {
  it('should restart on file change', async () => {
    const ps = spawnTsNodeDev('--respawn --poll simple.ts')
    await ps.waitForLine(/v1/)
    setTimeout(() => replaceText('dep.ts', 'v1', 'v2'), 250)
    await ps.waitForLine(/v2/)
    await ps.exit()
    replaceText('dep.ts', 'v2', 'v1')
  })

  it('allow watch arbitrary folder/file', async () => {
    const ps = spawnTsNodeDev('--respawn --watch folder,folder2 simple.ts')
    await ps.waitForLine(/v1/)
    setTimeout(() => touch(join(scriptsDir, 'folder/some-file')), 250)
    await ps.waitForLine(/Restarting.*some-file/)
    await ps.exit()
  })

  it('allow watch with a glob pattern', async () => {
    const ps = spawnTsNodeDev(['--respawn', '--watch', 'folder/**/*-file', 'simple.ts'])
    await ps.waitForLine(/v1/)
    setTimeout(() => touch(join(scriptsDir, 'folder/some-file')), 250)
    await ps.waitForLine(/Restarting.*some-file/)
    await ps.exit()
  })

  it('should report an error on start', async () => {
    const ps = spawnTsNodeDev('--respawn with-error.ts')
    await ps.waitForLine(/\[ERROR\]/)
    const out = ps.getStdout()
    const err = ps.getStderr()

    assert.match(err, /Compilation error in/, 'Reports error file')
    assert.match(out, /\[ERROR\].*Unable to compile TypeScript/, 'Report TS error')
    assert.match(out, /Argument of type/, 'Report TS error diagnostics')

    setTimeout(() => replaceText('with-error.ts', `'1'`, '1'), 250)

    await ps.waitForLine(/v1/)
    await ps.exit()
    replaceText('with-error.ts', '1', `'1'`)
  })

  it('should not output INFO messages with --quiet', async () => {
    const ps = spawnTsNodeDev('--respawn --poll --quiet simple.ts')
    await ps.waitForLine(/v1/)
    setTimeout(() => replaceText('dep.ts', 'v1', 'v2'), 250)
    await ps.waitForLine(/v2/)

    await ps.exit()

    assert.equal(ps.getStdout(), ['v1', 'v2', ''].join('\n'))

    replaceText('dep.ts', 'v2', 'v1')
  })

  it('should report an error with --log-error and continue to work', async () => {
    const ps = spawnTsNodeDev('--respawn --log-error with-error.ts')
    await ps.waitForErrorLine(/error/)

    assert.match(ps.getStderr(), /error.*Argument of type/, 'Reports error in stderr')

    setTimeout(() => replaceText('with-error.ts', `'1'`, '1'), 250)

    await ps.waitForLine(/Restarting:/)
    await ps.waitForLine(/v1/)
    await ps.exit()
    replaceText('with-error.ts', '1', `'1'`)
  })

  it('should restart on adding not imported module', async () => {
    const ps = spawnTsNodeDev('--respawn --error-recompile with-error.ts', {
      env: { TS_NODE_DEV_ERROR_RECOMPILE_TIMEOUT: 50 },
    })
    await ps.waitForLine(/[ERROR]/)

    setTimeout(() => replaceText('dep-ts-error.ts', 'number', 'string'), 250)

    await ps.waitForLine(/v1/)
    await ps.exit()
    replaceText('dep-ts-error.ts', 'string', 'number')
  })

  it('should recompile module on error and restarts', async () => {
    const notFoundSource = `export const fn = (x: number) => {
      return 'v1'
    }
    `
    const ps = spawnTsNodeDev('--respawn --error-recompile with-not-found.ts', {
      env: { TS_NODE_DEV_ERROR_RECOMPILE_TIMEOUT: 20 },
    })
    await ps.waitForLine(/[ERROR]/)

    setTimeout(() => writeFile('not-found.ts', notFoundSource), 250)

    await ps.waitForLine(/v1/)
    await ps.exit()
    removeFile('not-found.ts')
  })

  it('should handle allowJs option and compile JS modules', async () => {
    const cOptions = { allowJs: true, esModuleInterop: false }
    const ps = spawnTsNodeDev(
      [
        `--respawn`,
        `--compiler-options=${JSON.stringify(cOptions)}`,
        `js-module.js`,
      ].join(' ')
    )
    await ps.waitForLine(/JS MODULE/)
    await ps.exit()
  })

  it('should handle resolveJsonModule option and load JSON modules', async () => {
    const cOptions = { resolveJsonModule: true }
    const ps = spawnTsNodeDev(
      [
        `--respawn`,
        `--compiler-options=${JSON.stringify(cOptions)}`,
        `import-json`,
      ].join(' ')
    )
    await ps.waitForLine(/JSON DATA: { file: 'json' }/)
    await ps.exit()
  })

  describe('--dir and --script-mode flags', () => {
    it('should not allow --script-mode and --dir together', async () => {
      const ps = spawnTsNodeDev(
        [`--script-mode`, `--dir folder`, `simple.ts`].join(' ')
      )
      await ps.waitForErrorLine(/Script mode cannot be combined with `--dir`/)
      await ps.exit()
    })

    it('should use the tsconfig at --dir when defined', async () => {
      const ps = spawnTsNodeDev([`--dir dir-test`, `dir-test/index.ts`].join(' '))
      await ps.waitForLine(/\{ hello: 'world' \}/)
      await ps.exit()
    })

    it('should use the tsconfig at --script-mode when defined', async () => {
      const ps = spawnTsNodeDev([`-s`, `dir-test/index.ts`].join(' '))
      await ps.waitForLine(/\{ hello: 'world' \}/)
      await ps.exit()
    })

    it('should fail if not using --dir or --script-mode on dir-test/index.ts', {
      // TypeScript 6 deprecated esModuleInterop: false; the checker always
      // allows synthetic default imports, so there is no error to wait for.
      skip: tsMajor >= 6 && 'TypeScript 6+ always allows synthetic default imports',
    }, async () => {
      const cOptions = { allowJs: true, esModuleInterop: false }
      const ps = spawnTsNodeDev(
        [
          `--compiler-options=${JSON.stringify(cOptions)}`,
          `dir-test/index.ts`,
        ].join(' ')
      )
      await ps.waitForLine(/has no default export./)
      await ps.exit()
    })
  })

  it('should see each line when two lines arrive in one write', async () => {
    writeFile('one-write.ts', "process.stdout.write('FIRST LINE\\nSECOND LINE\\n')\n")
    const ps = spawnTsNodeDev('one-write.ts')
    await ps.waitForLine(/FIRST LINE/)
    await ps.waitForLine(/SECOND LINE/)
    await ps.exit()
    removeFile('one-write.ts')
  })

  describe('--prefer-ts-exts flag', () => {
    it('should require existing JS modules by default', async () => {
      const ps = spawnTsNodeDev([`--respawn`, `prefer/prefer`].join(' '))
      await ps.waitForLine(/PREFER DEP JS/)
      await ps.waitForLine(/PREFER TS/)
      await ps.exit()
    })

    it('should require TS modules with --ts-prefer-exts', async () => {
      const ps = spawnTsNodeDev(
        [`--respawn`, `--prefer-ts-exts`, `prefer/prefer`].join(' ')
      )
      await ps.waitForLine(/PREFER DEP TS/)
      await ps.waitForLine(/PREFER TS/)

      setTimeout(() => replaceText('prefer/prefer-dep.ts', 'DEP', 'DEP MOD'), 250)

      await ps.waitForLine(/PREFER DEP MOD TS/)

      await ps.exit()
      replaceText('prefer/prefer-dep.ts', 'DEP MOD', 'DEP')
    })
  })

  it('should handle --deps flag', async () => {
    const ps = spawnTsNodeDev([`--deps`, `--respawn`, `req-package`].join(' '))

    await ps.waitForLine(/PACKAGE/)

    setTimeout(
      () => replaceText('node_modules/package/index.js', 'PACKAGE', 'CHANGED PACKAGE'),
      100
    )

    await ps.waitForLine(/CHANGED PACKAGE/)
    await ps.exit()
  })

  it('should handle deep deps with --deps flag', async () => {
    const ps = spawnTsNodeDev([`--all-deps`, `--respawn`, `req-package`].join(' '))

    await ps.waitForLine(/PACKAGE/)

    setTimeout(
      () =>
        replaceText(
          'node_modules/package/node_modules/level2-package/index.js',
          'PACKAGE',
          'CHANGED PACKAGE'
        ),
      100
    )

    await ps.waitForLine(/CHANGED PACKAGE/)
    await ps.exit()
  })

  it('should put compiled sources in custom --cache-directory', async () => {
    const cacheDir = join(tmpDir, 'test-cached-dir')
    fs.rmSync(cacheDir, { recursive: true, force: true })
    const ps = spawnTsNodeDev([`--cache-directory`, cacheDir, `simple.ts`])
    await ps.waitForLine(/v1/)
    await ps.exit()
    assert.equal(fs.readdirSync(cacheDir)[0], 'compiled', '"compiled" dir is there')
  })

  it('prints the TypeScript version it compiles with', async () => {
    const ps = spawnTsNodeDev('--respawn simple.ts')
    await ps.waitForLine(/v1/)
    await ps.exit()
    const ts = require(require.resolve('typescript/package.json', { paths: [scriptsDir] }))
    assert.match(
      ps.getStdout(),
      new RegExp(`ts-node-dev-next ver\\. .*\\(using ts-node-next ver\\. .*typescript ver\\. ${ts.version.replace(/\./g, '\\.')}`)
    )
  })
})
