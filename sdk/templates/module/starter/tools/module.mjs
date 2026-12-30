import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import config from '../alw.json' with { type: 'json' }

const tool = pathToFileURL(resolve(config.sdk, 'tools/starter.mjs'))
const { run } = await import(tool.href)
await run(process.argv[2])
