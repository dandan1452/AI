import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { plainSeal } from '../server/system'
import { KeyStore } from './backend'

let dir: string

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'parallax-keys-'))
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('KeyStore (Memory-Only Mode)', () => {
  it('keeps keys in shared process memory without ever writing api-keys.json to disk', async () => {
    const file = join(dir, 'api-keys.json')
    const web = new KeyStore(file, plainSeal.seal, plainSeal.unseal, { allowUnlistedProvider: true })
    const plugin = new KeyStore(file, plainSeal.seal, plainSeal.unseal, { allowUnlistedProvider: true })
    await web.load()
    await plugin.load()

    await web.set('openai', 'key-one', 'https://api.openai.com/v1')
    await plugin.set('anthropic', 'key-two', 'https://api.anthropic.com')
    await Promise.all([
      web.set('groq', 'key-three', 'https://api.groq.com/openai/v1'),
      web.set('xai', 'key-four', 'https://api.x.ai/v1'),
    ])

    // Pure memory mode: zero disk file created
    expect(existsSync(file)).toBe(false)
    expect(web.mode).toBe('memory')

    await plugin.refresh()
    expect(
      plugin
        .list()
        .map((k) => k.providerId)
        .sort(),
    ).toEqual(['anthropic', 'groq', 'openai', 'xai'])
    expect(plugin.keyFor('openai', new URL('https://api.openai.com/v1/models'))).toBe('key-one')
    expect(() => plugin.keyFor('openai', new URL('https://evil.example/v1'))).toThrow(/locked to https:\/\/api.openai.com/)

    await plugin.remove('openai')
    await web.refresh()
    expect(
      web
        .list()
        .map((k) => k.providerId)
        .sort(),
    ).toEqual(['anthropic', 'groq', 'xai'])
    expect(existsSync(file)).toBe(false)
  })
})
