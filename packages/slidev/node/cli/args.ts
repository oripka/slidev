import process from 'node:process'
import { parseArgs } from 'node:util'

/**
 * A small command-line parser on top of `node:util` `parseArgs`, covering what the CLI used
 * from yargs: commands with a positional entry (or entries), aliases, defaults, numbers,
 * allowed values, `--no-<flag>`, strict unknown-option errors, `--help` and `--version`.
 * Keys stay as written (`with-clicks`), which is what the commands read.
 */

export interface OptionSpec {
  type: 'string' | 'boolean' | 'number'
  alias?: string
  default?: string | boolean | number
  choices?: readonly string[]
  describe?: string
  /** A string option that may also stand alone (`--remote` means an empty value) */
  optionalValue?: boolean
}

export type OptionsSpec = Record<string, OptionSpec>

export interface CommandSpec {
  /** Name as typed; '' for the default command */
  name: string
  describe: string
  /** `entry` takes one optional file, `entries` any number; both default to slides.md */
  positional?: 'entry' | 'entries'
  options: OptionsSpec
  handler: (args: Record<string, any>) => unknown
}

export const ENTRY_DEFAULT = 'slides.md'

export class CliError extends Error {}

function describeOption(name: string, spec: OptionSpec) {
  const flag = `${spec.alias ? `-${spec.alias}, ` : '    '}--${name}${spec.type === 'boolean' ? '' : ` <${spec.type}>`}`
  const extra = [
    spec.choices ? `[${spec.choices.join('|')}]` : '',
    spec.default !== undefined ? `(default: ${JSON.stringify(spec.default)})` : '',
  ].filter(Boolean).join(' ')
  return `  ${flag.padEnd(30)} ${spec.describe || ''}${extra ? ` ${extra}` : ''}`
}

export function formatHelp(scriptName: string, commands: CommandSpec[], command?: CommandSpec) {
  if (!command) {
    const lines = [`Usage: ${scriptName} [command] [entry] [options]`, '', 'Commands:']
    for (const c of commands)
      lines.push(`  ${(c.name || '[entry]').padEnd(16)} ${c.describe}`)
    lines.push('', `Run "${scriptName} <command> --help" for the options of a command.`)
    lines.push('', 'Options:', `  -h, --help                     show help`, `  -v, --version                  show version`)
    return lines.join('\n')
  }
  const pos = command.positional === 'entries' ? ' [entry..]' : command.positional === 'entry' ? ' [entry]' : ''
  const lines = [`Usage: ${scriptName}${command.name ? ` ${command.name}` : ''}${pos} [options]`, '', command.describe, '', 'Options:']
  for (const [name, spec] of Object.entries(command.options))
    lines.push(describeOption(name, spec))
  lines.push(`  -h, --help                     show help`)
  return lines.join('\n')
}

/**
 * Parse `argv` (without the command name) for one command.
 */
export function parseCommandArgs(argv: string[], command: CommandSpec): Record<string, any> {
  const parseOptions: Record<string, { type: 'string' | 'boolean', short?: string }> = {
    help: { type: 'boolean', short: 'h' },
  }
  for (const [name, spec] of Object.entries(command.options))
    parseOptions[name] = { type: spec.type === 'boolean' ? 'boolean' : 'string', ...(spec.alias ? { short: spec.alias } : {}) }

  // `--remote` without a value: give it an explicit empty one
  const optional = new Set(Object.entries(command.options).filter(([, o]) => o.optionalValue).map(([n]) => `--${n}`))
  argv = argv.map((token, i) => optional.has(token) && (i === argv.length - 1 || argv[i + 1].startsWith('-')) ? `${token}=` : token)

  let parsed: ReturnType<typeof parseArgs>
  try {
    parsed = parseArgs({ args: argv, options: parseOptions, allowPositionals: true, allowNegative: true, strict: true })
  }
  catch (e) {
    throw new CliError((e as Error).message)
  }

  const values = parsed.values as Record<string, string | boolean | undefined>
  const args: Record<string, any> = {}
  if (values.help)
    args.help = true

  for (const [name, spec] of Object.entries(command.options)) {
    let value: any = values[name]
    if (value === undefined) {
      value = spec.default
    }
    else if (spec.type === 'number') {
      const n = Number(value)
      if (Number.isNaN(n))
        throw new CliError(`Option --${name} expects a number, got "${value}"`)
      value = n
    }
    if (value !== undefined && spec.choices && !spec.choices.includes(value))
      throw new CliError(`Option --${name} must be one of ${spec.choices.join(', ')}, got "${value}"`)
    if (value !== undefined)
      args[name] = value
  }

  const positionals = parsed.positionals
  if (command.positional === 'entries') {
    args.entry = positionals.length ? positionals : [ENTRY_DEFAULT]
  }
  else if (command.positional === 'entry') {
    if (positionals.length > 1)
      throw new CliError(`Unexpected arguments: ${positionals.slice(1).join(' ')}`)
    args.entry = positionals[0] ?? ENTRY_DEFAULT
  }
  else if (positionals.length) {
    throw new CliError(`Unexpected arguments: ${positionals.join(' ')}`)
  }
  return args
}

/**
 * Pick the command from argv, parse its options and run it. The first positional selects a
 * command when it names one; otherwise the default command ('') gets all arguments.
 */
export async function runCli(scriptName: string, version: string, commands: CommandSpec[], argv = process.argv.slice(2)) {
  if (argv[0] === '-v' || argv[0] === '--version') {
    console.log(version)
    return
  }
  if (argv.length === 1 && (argv[0] === '-h' || argv[0] === '--help')) {
    console.log(formatHelp(scriptName, commands))
    return
  }
  const named = commands.find(c => c.name && c.name === argv[0])
  const command = named || commands.find(c => c.name === '')!
  const rest = named ? argv.slice(1) : argv
  try {
    const args = parseCommandArgs(rest, command)
    if (args.help) {
      console.log(formatHelp(scriptName, commands, command))
      return
    }
    await command.handler(args)
  }
  catch (e) {
    if (e instanceof CliError) {
      console.error(`${formatHelp(scriptName, commands, command)}\n\n${e.message}`)
      process.exit(1)
    }
    throw e
  }
}
