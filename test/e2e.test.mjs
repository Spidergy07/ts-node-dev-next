// End-to-end test of the packed package, the way a user installs it.
//
// For each TypeScript version in TS_VERSIONS (default "5,6,7.0.2") it installs
// the packed ts-node-dev-next tarball, ts-node-next and that TypeScript into a
// fresh project outside the repo, starts a .ts HTTP server with
// `ts-node-dev-next --respawn`, edits a file and checks the server restarts
// with the new code. It also checks a type error is reported and that the
// server comes back once the error is fixed.
//
// ts-node-next comes from TS_NODE_NEXT_TARBALL when set (a path to a packed
// ts-node-next .tgz), otherwise from the npm registry.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8'))
const tsVersions = (process.env.TS_VERSIONS || '5,6,7.0.2').split(',').map((v) => v.trim()).filter(Boolean)
const tsNodeNextSpec = process.env.TS_NODE_NEXT_TARBALL
  ? path.resolve(process.env.TS_NODE_NEXT_TARBALL)
  : `ts-node-next@${pkg.dependencies['ts-node-next']}`

// Run npm the same way the test was started (npm run / plain node).
const npmCli = process.env.npm_execpath
const npm = (args, cwd) =>
  npmCli && npmCli.endsWith('.js')
    ? execFileSync(process.execPath, [npmCli, ...args], { cwd, encoding: 'utf8', stdio: 'pipe' })
    : execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd, encoding: 'utf8', stdio: 'pipe' })

let workDir
let tarball

before(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsnd-next-e2e-'))
  const out = npm(['pack', '--ignore-scripts', '--json', '--pack-destination', workDir], repoDir)
  // npm 10 prints an array, npm 12 an object keyed by package name.
  const packed = JSON.parse(out)
  const entry = Array.isArray(packed) ? packed[0] : Object.values(packed)[0]
  tarball = path.join(workDir, entry.filename)
})

after(() => {
  if (process.env.KEEP_E2E_DIRS !== '1') fs.rmSync(workDir, { recursive: true, force: true })
})

const serverSource = `import * as http from 'node:http'
import { message } from './message'

const server = http.createServer((_req, res) => {
  res.end(message())
})
server.listen(0, '127.0.0.1', () => {
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  console.log('listening on ' + port)
})
`

const messageSource = (text) => `export const message = (): string => '${text}'
`

function get(port) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: '/' }, (res) => {
        let body = ''
        res.on('data', (c) => (body += c))
        res.on('end', () => resolve(body))
      })
      .on('error', reject)
  })
}

function startDev(projectDir, args) {
  const bin = path.join(projectDir, 'node_modules', 'ts-node-dev-next', 'lib', 'bin.js')
  const ps = spawn(process.execPath, [bin, ...args], { cwd: projectDir, env: { ...process.env, FORCE_COLOR: '0' } })
  let stdout = ''
  let stderr = ''
  const waiters = []
  const check = () => {
    for (const w of [...waiters]) {
      const all = w.stream === 'stdout' ? stdout : stderr
      const m = all.slice(w.from).match(w.pattern)
      if (m) {
        waiters.splice(waiters.indexOf(w), 1)
        clearTimeout(w.timer)
        w.resolve(m)
      }
    }
  }
  ps.stdout.on('data', (d) => {
    stdout += d
    check()
  })
  ps.stderr.on('data', (d) => {
    stderr += d
    check()
  })
  const waitFor = (pattern, stream = 'stdout', from) =>
    new Promise((resolve, reject) => {
      const w = {
        pattern,
        stream,
        from: from ?? 0,
        resolve,
      }
      w.timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(w), 1)
        reject(new Error(`timed out waiting for ${pattern} on ${stream}\nstdout:\n${stdout}\nstderr:\n${stderr}`))
      }, 60000)
      waiters.push(w)
      check()
    })
  const stop = () =>
    new Promise((resolve) => {
      if (ps.exitCode !== null || ps.signalCode !== null) return resolve()
      ps.on('exit', () => resolve())
      ps.kill('SIGTERM')
    })
  return { ps, waitFor, stop, output: () => ({ stdout, stderr }) }
}

for (const tsVersion of tsVersions) {
  test(`typescript@${tsVersion}`, async (t) => {
    const projectDir = path.join(workDir, `ts-${tsVersion}`)
    fs.mkdirSync(path.join(projectDir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(projectDir, 'package.json'),
      JSON.stringify({ name: `consumer-ts-${tsVersion.replace(/\W/g, '-')}`, private: true }, null, 2)
    )
    fs.writeFileSync(
      path.join(projectDir, 'tsconfig.json'),
      JSON.stringify(
        { compilerOptions: { module: 'commonjs', target: 'es2022', strict: true, types: ['node'], skipLibCheck: true } },
        null,
        2
      )
    )
    fs.writeFileSync(path.join(projectDir, 'src', 'server.ts'), serverSource)
    fs.writeFileSync(path.join(projectDir, 'src', 'message.ts'), messageSource('v1'))
    npm(['install', '--no-audit', '--no-fund', tarball, tsNodeNextSpec, `typescript@${tsVersion}`, '@types/node'], projectDir)
    const installedTs = JSON.parse(
      fs.readFileSync(path.join(projectDir, 'node_modules', 'typescript', 'package.json'), 'utf8')
    ).version

    await t.test('tsc on PATH is still the installed TypeScript', () => {
      const tscVersion = execFileSync(path.join(projectDir, 'node_modules', '.bin', 'tsc'), ['-v'], {
        encoding: 'utf8',
      })
      assert.match(tscVersion, new RegExp(installedTs.replace(/\./g, '\\.')))
    })

    await t.test('starts a .ts server and restarts it when a file changes', async () => {
      const dev = startDev(projectDir, ['--respawn', 'src/server.ts'])
      try {
        const banner = await dev.waitFor(/ts-node-dev-next ver\. .*\)/)
        assert.match(banner[0], new RegExp(`typescript ver\\. ${installedTs.replace(/\./g, '\\.')}`))
        if (installedTs.startsWith('7.')) assert.match(banner[0], /compiling with the TypeScript 6\.\d+\.\d+ API/)
        let m = await dev.waitFor(/listening on (\d+)/)
        assert.equal(await get(Number(m[1])), 'v1')

        const mark = dev.output().stdout.length
        fs.writeFileSync(path.join(projectDir, 'src', 'message.ts'), messageSource('v2'))
        await dev.waitFor(/Restarting: .*message\.ts has been modified/, 'stdout', mark)
        m = await dev.waitFor(/listening on (\d+)/, 'stdout', mark)
        assert.equal(await get(Number(m[1])), 'v2')
      } finally {
        await dev.stop()
        fs.writeFileSync(path.join(projectDir, 'src', 'message.ts'), messageSource('v1'))
      }
    })

    await t.test('reports a type error, then restarts once it is fixed', async () => {
      fs.writeFileSync(path.join(projectDir, 'src', 'message.ts'), `export const message = (): string => 42\n`)
      const dev = startDev(projectDir, ['--respawn', 'src/server.ts'])
      try {
        await dev.waitFor(/\[ERROR\].*Unable to compile TypeScript/)
        await dev.waitFor(/TS2322/)
        const mark = dev.output().stdout.length
        fs.writeFileSync(path.join(projectDir, 'src', 'message.ts'), messageSource('fixed'))
        const m = await dev.waitFor(/listening on (\d+)/, 'stdout', mark)
        assert.equal(await get(Number(m[1])), 'fixed')
      } finally {
        await dev.stop()
        fs.writeFileSync(path.join(projectDir, 'src', 'message.ts'), messageSource('v1'))
      }
    })

    await t.test('--transpile-only runs code with type errors', async () => {
      fs.writeFileSync(path.join(projectDir, 'src', 'message.ts'), `export const message = (): string => 42 as any as string + ''\nconst n: number = 'not a number'\n`)
      const dev = startDev(projectDir, ['--respawn', '--transpile-only', 'src/server.ts'])
      try {
        const m = await dev.waitFor(/listening on (\d+)/)
        assert.equal(await get(Number(m[1])), '42')
      } finally {
        await dev.stop()
        fs.writeFileSync(path.join(projectDir, 'src', 'message.ts'), messageSource('v1'))
      }
    })
  })
}
