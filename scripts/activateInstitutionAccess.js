import {spawnSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import path from 'node:path'
import dotenv from 'dotenv'
import {Client} from 'pg'

dotenv.config({path: '.env.local'})

const DEFAULT_WORKBOOK = path.resolve('..', '..', '..', 'CC institutional IP ranges 2026-12-01.xlsx')
const args = process.argv.slice(2)
const apply = args.includes('--apply')
const target = args.find(arg => arg.startsWith('--target='))?.split('=')[1] || 'dev'
const workbookArgument = args.find(arg => arg !== '--apply' && !arg.startsWith('--target='))
const workbookPath = path.resolve(workbookArgument || DEFAULT_WORKBOOK)
const targets = {
  dev: {
    branchId: 'br-delicate-star-bc14qolm',
    host: 'ep-morning-term-bc31g189.c-16.us-east-1.aws.neon.tech',
  },
  production: {
    branchId: 'br-tiny-queen-bck93r9u',
    host: 'ep-still-surf-bc79b1e6.c-16.us-east-1.aws.neon.tech',
  },
}
const targetConfig = targets[target]

const workbookReader = String.raw`
import hashlib, json, openpyxl, re, sys, unicodedata
book = openpyxl.load_workbook(sys.argv[1], read_only=True, data_only=True)
sheet = book['Institutions']
headers = [cell.value for cell in next(sheet.iter_rows(min_row=1, max_row=1))]
if 'Institution' not in headers:
    raise SystemExit('Institution sheet is missing the Institution column')
index = headers.index('Institution')
def slug_id(name):
    value = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode().lower()
    value = re.sub(r'[^a-z0-9]+', '-', value).strip('-')
    if not value:
        raise ValueError('Institution name cannot be converted to an ID')
    if len(value) > 80:
        suffix = hashlib.sha1(name.encode('utf8')).hexdigest()[:10]
        value = value[:69].rstrip('-') + '-' + suffix
    return value
institutions = {}
for row in sheet.iter_rows(min_row=2, values_only=True):
    name = ' '.join(str(row[index] or '').split())
    if not name:
        continue
    key = name.casefold()
    candidate = slug_id(name)
    if candidate in institutions and institutions[candidate]['key'] != key:
        suffix = hashlib.sha1(key.encode('utf8')).hexdigest()[:10]
        candidate = candidate[:69].rstrip('-') + '-' + suffix
    institutions.setdefault(candidate, {'id': candidate, 'key': key})
print(json.dumps([{'id': value['id']} for value in institutions.values()]))
`

function readInstitutionIds() {
  if (!existsSync(workbookPath)) throw new Error('Institution workbook was not found')
  const result = spawnSync('py', ['-c', workbookReader, workbookPath], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error('Could not read institution IDs from workbook')
  return JSON.parse(result.stdout).map(row => row.id)
}

function contractWindow() {
  const from = new Date()
  from.setHours(0, 0, 0, 0)
  const until = new Date(from)
  until.setFullYear(until.getFullYear() + 1)
  return {from, until}
}

async function main() {
  if (!targetConfig) throw new Error('Target must be dev or production')
  if (target === 'dev' &&
      (process.env.NEON_BRANCH !== 'dev' || process.env.NEON_BRANCH_ID !== targetConfig.branchId)) {
    throw new Error('Refusing to use a database other than the verified dev branch')
  }
  const databaseUrl = target === 'dev' ? process.env.DATABASE_URL_UNPOOLED : process.env.IMPORT_DATABASE_URL
  if (!databaseUrl || new URL(databaseUrl).hostname !== targetConfig.host) {
    throw new Error(`Database URL does not match the verified ${target} branch`)
  }

  const institutionIds = readInstitutionIds()
  if (institutionIds.length !== 65 || new Set(institutionIds).size !== institutionIds.length) {
    throw new Error('Expected 65 unique institutions from the workbook')
  }
  const {from, until} = contractWindow()
  const client = new Client({connectionString: databaseUrl})
  try {
    await client.connect()
    const result = await client.query(
      `SELECT count(*)::int AS institutions,
              count(*) FILTER (WHERE status = 'active')::int AS active_institutions,
              (SELECT count(*)::int FROM institution_ip_ranges r
               WHERE r.institution_id = ANY($1::varchar[])) AS ranges,
              (SELECT count(*)::int FROM institution_ip_ranges r
               WHERE r.institution_id = ANY($1::varchar[]) AND r.enabled = true) AS enabled_ranges
       FROM institutions WHERE id = ANY($1::varchar[])`,
      [institutionIds]
    )
    const counts = result.rows[0]
    if (counts.institutions !== 65 || counts.ranges !== 15950) {
      throw new Error('Expected 65 institutions and 15,950 mapped ranges; refusing activation')
    }

    console.log(JSON.stringify({mode: apply ? 'apply' : 'dry-run', target, ...counts,
      willEnableRanges: counts.ranges - counts.enabled_ranges,
      validFrom: from.toISOString(), validUntil: until.toISOString()}))
    if (!apply) return

    await client.query('BEGIN')
    await client.query(
      `UPDATE institutions
       SET status = 'active', valid_from = $2, valid_until = $3, updated_at = now()
       WHERE id = ANY($1::varchar[])`,
      [institutionIds, from, until]
    )
    const updated = await client.query(
      `UPDATE institution_ip_ranges
       SET enabled = true, updated_at = now()
       WHERE institution_id = ANY($1::varchar[])`,
      [institutionIds]
    )
    await client.query('COMMIT')
    console.log(JSON.stringify({result: 'complete', target, institutionsActivated: counts.institutions,
      rangesEnabled: updated.rowCount, validFrom: from.toISOString(), validUntil: until.toISOString()}))
  } catch (error) {
    try { await client.query('ROLLBACK') } catch {}
    throw error
  } finally {
    await client.end().catch(() => {})
  }
}

main().catch(error => {
  console.error(error.message || 'Institution activation failed')
  process.exitCode = 1
})
