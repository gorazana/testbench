import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const excluded = new Set(['.git', 'go.mod', 'go.sum', 'go.work', 'go.work.sum', 'node_modules', '_testbench'])
const validName = /^[a-z][a-z0-9_]{0,31}$/
const isValidName = value => typeof value === 'string' && value.match(validName)?.[0] === value
const registryPath = app => join(app, '.testbench-packages.json')
const registry = app => existsSync(registryPath(app)) ? JSON.parse(readFileSync(registryPath(app), 'utf8')) : {}

function inspect(source) {
  const manifest = JSON.parse(readFileSync(join(source, 'module.json'), 'utf8'))
  const mod = readFileSync(join(source, 'go.mod'), 'utf8').match(/^module\s+(\S+)\s*$/m)?.[1]
  if (!isValidName(manifest.key) || !isValidName(manifest.defaultGroup) || !mod || !existsSync(join(source, 'module.go'))) {
    throw new Error('package needs a valid key, defaultGroup, go.mod and module.go')
  }
  function walk(directory, top = false) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if ((top && excluded.has(entry.name)) || entry.name === '.git' || entry.name === 'node_modules') continue
      const path = join(directory, entry.name)
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) throw new Error(`unsupported package file: ${path}`)
      if (entry.isDirectory()) walk(path)
    }
  }
  walk(source, true)
  return { key: manifest.key, group: manifest.defaultGroup, mod }
}

// Go resolves the original package checkout through replace; these ordinary
// files provide discovery, type generation and runtime/frontend resources.
// Omitting go.mod lets the existing generator read the copied props package
// through the application's module path without changing Core's templates.
export function materialize(appPath, packagePath) {
  const app = realpathSync(appPath)
  const source = realpathSync(packagePath)
  const { key, group, mod } = inspect(source)
  const target = join(app, 'modules', group, key)
  const inside = (parent, child) => { const path = relative(parent, child); return path === '' || (path !== '..' && !path.startsWith('../') && !path.startsWith('/')) }
  if (inside(source, target) || inside(target, source)) throw new Error('package source and snapshot cannot contain one another')
  const packages = registry(app)
  const previous = packages[key]
  if (previous && (previous.group !== group || previous.mod !== mod)) throw new Error(`module key ${key} is already registered`)
  for (const directory of [join(app, 'modules'), dirname(target)]) {
    try {
      if (!lstatSync(directory).isDirectory()) throw new Error(`snapshot parent must be a real directory: ${directory}`)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      mkdirSync(directory)
    }
  }
  if (existsSync(target) || (() => { try { return lstatSync(target).isSymbolicLink() } catch { return false } })()) {
    if (lstatSync(target).isSymbolicLink()) {
      if (realpathSync(target) !== source) throw new Error(`refusing to replace unrelated link: ${target}`)
      unlinkSync(target)
    } else {
      if (!previous) throw new Error(`refusing to replace unregistered directory: ${target}`)
      rmSync(target, { recursive: true })
    }
  }
  cpSync(source, target, {
    recursive: true,
    filter(path) {
      const parts = relative(source, path).split(/[\\/]/)
      return !excluded.has(parts[0]) && !parts.includes('.git') && !parts.includes('node_modules')
    },
  })
  packages[key] = { group, mod, source }
  writeFileSync(registryPath(app), JSON.stringify(packages, null, 2) + '\n')
  return target
}

export function refresh(appPath) {
  for (const entry of Object.values(registry(resolve(appPath)))) materialize(appPath, entry.source)
}

// Refuse a gate that would mix Go/frontend code from one checkout with feature
// tests from another. Validate before preparation or copied-test replacement.
export function validateInstallation(appPath, packagePath) {
  const app = realpathSync(appPath)
  const source = realpathSync(packagePath)
  const identity = inspect(source)
  const packages = registry(app)
  const installed = Object.hasOwn(packages, identity.key) ? packages[identity.key] : undefined
  if (!installed) throw new Error(`module ${identity.key} is not registered; run testbench add first`)
  if (installed.group !== identity.group || installed.mod !== identity.mod) {
    throw new Error(`module ${identity.key} does not match its registered identity; run testbench add first`)
  }
  if (typeof installed.source !== 'string' || realpathSync(installed.source) !== source) {
    throw new Error(`module ${identity.key} does not match its registered checkout; run testbench add first`)
  }
  // Go parses its own module syntax, including quoted paths and replace blocks.
  // This command only reads go.mod; it cannot download a different toolchain.
  const result = spawnSync('go', ['mod', 'edit', '-json'], {
    cwd: app,
    encoding: 'utf8',
    env: { ...process.env, GOWORK: 'off', GOTOOLCHAIN: 'local' },
  })
  if (result.error || result.status !== 0) {
    throw new Error(`cannot inspect app go.mod: ${result.error?.message || result.stderr?.trim() || 'go mod edit failed'}`)
  }
  const appModule = JSON.parse(result.stdout)
  if (!appModule.Require?.some(required => required.Path === identity.mod)) {
    throw new Error(`${identity.mod} is not required by the app; run testbench add first`)
  }
  const replacements = (appModule.Replace ?? []).filter(replacement => replacement.Old.Path === identity.mod)
  // add owns one unversioned local replacement. Refuse version-specific
  // overrides, which can otherwise select another checkout after MVS.
  if (replacements.length !== 1 || replacements[0].Old.Version || replacements[0].New.Version) {
    throw new Error(`${identity.mod} needs one unversioned local Go replacement; run testbench add first`)
  }
  if (realpathSync(resolve(app, replacements[0].New.Path)) !== source) {
    throw new Error(`Go replacement does not match the registered checkout for ${identity.mod}`)
  }
  return { ...identity, source }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, app, source] = process.argv.slice(2)
  if (command === 'add' && app && source) materialize(app, source)
  else if (command === 'refresh' && app) refresh(app)
  else if (command === 'check' && app && source) validateInstallation(app, source)
  else throw new Error('usage: materialize.mjs add <app> <package> | check <app> <package> | refresh <app>')
}
