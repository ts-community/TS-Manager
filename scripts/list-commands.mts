import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Solo carga definiciones. No ejecuta comandos ni conecta Discord o MongoDB.
Object.assign(process.env, { TOKEN: 'inventory-fixture', MONGO_URL: 'mongodb://127.0.0.1:37191', GUILD_ID: '1093864130030612521', PREFIX: '!' })
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const entries: unknown[] = []
for (const type of ['slash', 'prefix', 'contextMenu']) {
  for (const permission of ['admin', 'staff', 'member']) {
    const dir = path.join(root, 'src/commands', type, permission)
    for (const file of await fs.readdir(dir).catch(() => [])) {
      if (!file.endsWith('.ts')) continue
      const { default: command } = await import(pathToFileURL(path.join(dir, file)).href)
      const json = command.data?.toJSON()
      const entry = {
        type, permission, name: json?.name ?? path.basename(file, '.ts'),
        path: path.relative(root, path.join(dir, file)).replaceAll('\\', '/'),
        description: json?.description ?? command.description ?? null,
        aliases: command.aliases ?? [], cooldown: command.cooldown ?? null,
        options: json?.options ?? [], autocomplete: typeof command.autocomplete === 'function'
      }
      entries.push(entry)
      const actions = (entry.options.find((option: { name: string }) => option.name === 'accion')?.choices ?? []).map((choice: { value: string }) => choice.value)
      const subcommands = entry.options.filter((option: { type: number }) => option.type === 1).map((option: { name: string }) => option.name)
      console.log(`${permission.padEnd(6)} ${type.padEnd(6)} ${entry.name}${actions.length ? ' accion: '+actions.join(', ') : subcommands.length ? ' subcomandos: '+subcommands.join(', ') : ''}`)
    }
  }
}
await fs.writeFile(path.join(root, 'qa/revision-comandos.json'), JSON.stringify(entries, null, 2) + '\n')
console.log(`Total: ${entries.length}. Inventario actualizado en qa/revision-comandos.json`)
