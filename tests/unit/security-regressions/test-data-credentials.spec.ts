import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { verifyPassword } from 'better-auth/crypto'
import { describe, expect, it } from 'vitest'

type SeededAccount = { password: string; providerId: string }

const nodeRequire = createRequire(import.meta.url)
const readFixtureAccounts = (directory: string) => readFileSync(`${directory}/accounts.json`, 'utf8')

/** Runs the seed script that the installer writes for the database container on one accounts fixture. */
const seedAccounts = (fixture: string, env: Record<string, string>): SeededAccount[] => {
  const installer = readFileSync('deploy-space.sh', 'utf8').replaceAll('\r\n', '\n')
  const script = installer.match(/cat > "\$MONGO_SEED_FILE" <<'EOF'\n([\s\S]*?)\nEOF\n/)![1]
  const inserted: SeededAccount[] = []
  const collection = {
    deleteMany: () => undefined,
    insertMany: (documents: SeededAccount[]) => {
      inserted.push(...documents)
      return { insertedIds: {} }
    },
  }
  const files = { readdirSync: () => ['accounts.json'], readFileSync: () => fixture }
  vm.runInNewContext(script, {
    db: { getSiblingDB: () => ({ getCollection: () => collection }) },
    print: () => undefined,
    process: { env: { MONGO_APP_DB_NAME: 'fixture', ...env } },
    require: (name: string) => (name === 'fs' ? files : nodeRequire(name)),
  })
  return inserted
}

describe.each(['testdata', 'testdata1'])('Test login of %s', (directory) => {
  it('has no password hash in the repository', () => {
    const accounts: SeededAccount[] = JSON.parse(readFixtureAccounts(directory))
    expect(accounts.length).toBeGreaterThan(0)
    // Better Auth only verifies "<salt>:<key>" values.
    expect(accounts.filter((account) => account.password.includes(':'))).toEqual([])
  })

  it('signs in with the password of the deploy only', async () => {
    const [account] = seedAccounts(readFixtureAccounts(directory), {
      TEST_ADMIN_PASSWORD: 'fixture-deploy-value',
    })
    expect(account.providerId).toBe('credential')
    expect(
      await verifyPassword({ hash: account.password, password: 'fixture-deploy-value' }),
    ).toBe(true)
    expect(await verifyPassword({ hash: account.password, password: 'another-value' })).toBe(false)
  })

  it('stops seeding when the deploy supplies no password', () => {
    expect(() => seedAccounts(readFixtureAccounts(directory), {})).toThrow('TEST_ADMIN_PASSWORD')
  })
})
