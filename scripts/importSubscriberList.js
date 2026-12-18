import {spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync} from 'node:fs'
import path from 'node:path'
import dotenv from 'dotenv'
import {Client} from 'pg'

dotenv.config({path: '.env.local'})

const DEFAULT_WORKBOOK = path.resolve('..', '..', '..', 'Subscriber_list_23-11-2026 (2).xlsx')
const args = process.argv.slice(2)
const apply = args.includes('--apply')
const target = args.find(argument => argument.startsWith('--target='))?.split('=')[1] || 'dev'
const workbookArgument = args.find(argument => argument !== '--apply' && !argument.startsWith('--target='))
const workbookPath = path.resolve(workbookArgument || DEFAULT_WORKBOOK)
const targets = {
  dev: {
    branchId: 'br-delicate-star-bc14qolm',
    branchHost: 'ep-morning-term-bc31g189.c-16.us-east-1.aws.neon.tech',
  },
  production: {
    branchId: 'br-tiny-queen-bck93r9u',
    branchHost: 'ep-still-surf-bc79b1e6.c-16.us-east-1.aws.neon.tech',
  },
}
const targetConfig = targets[target]
const SOURCE_UTC_OFFSET_MINUTES = 330
const memberstackKey = process.env.MEMBERSTACK_SECRET_KEY
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const workbookReader = String.raw`
import datetime, json, openpyxl, sys
book = openpyxl.load_workbook(sys.argv[1], read_only=True, data_only=True)
sheet = book.active
headers = [cell.value for cell in next(sheet.iter_rows(min_row=1, max_row=1))]
required = ['Id', 'Email', 'First_Name', 'Last_Name', 'Country', 'Profession', 'Active', 'subscription_From', 'subscription_To']
missing = [name for name in required if name not in headers]
if missing:
    raise SystemExit('Workbook is missing required columns')
indices = {name: headers.index(name) for name in required}
def iso_date(value):
    if isinstance(value, datetime.datetime):
        value = value.date()
    if isinstance(value, datetime.date):
        return value.isoformat()
    if not value:
        return None
    text = str(value).strip()
    try:
        return datetime.datetime.strptime(text, '%d/%m/%Y').date().isoformat()
    except ValueError:
        return datetime.date.fromisoformat(text[:10]).isoformat()
rows = []
for sheet_row, source in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
    if not any(value not in (None, '') for value in source):
        continue
    row = {name: source[indices[name]] for name in required}
    email = str(row['Email'] or '').strip().lower()
    if not email:
        raise SystemExit('Workbook contains a row without an email')
    rows.append({
      'sheetRow': sheet_row,
        'sourceId': str(row['Id'] or '').strip(),
        'email': email,
        'firstName': str(row['First_Name'] or '').strip(),
        'lastName': str(row['Last_Name'] or '').strip(),
        'country': str(row['Country'] or '').strip(),
        'profession': str(row['Profession'] or '').strip(),
        'active': str(row['Active']).strip().lower() == 'true',
        'startsOn': iso_date(row['subscription_From']),
        'endsOn': iso_date(row['subscription_To']),
    })
print(json.dumps(rows))
`

function readWorkbook() {
  if (!existsSync(workbookPath)) throw new Error('Subscriber workbook was not found')
  const result = spawnSync('py', ['-c', workbookReader, workbookPath], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error('Could not parse subscriber workbook')
  return JSON.parse(result.stdout)
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function endExclusive(endsOn) {
  const [year, month, day] = endsOn.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + 1) - SOURCE_UTC_OFFSET_MINUTES * 60_000).toISOString()
}

function previousUtcEndExclusive(endsOn) {
  const date = new Date(`${endsOn}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString()
}

function localToday() {
  return new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Kolkata'}).format(new Date())
}

async function requestMemberstack(route, options = {}) {
  const response = await fetch(`https://admin.memberstack.com${route}`, {
    ...options,
    redirect: 'error',
    headers: {
      Accept: 'application/json',
      'X-API-KEY': memberstackKey,
      ...(options.body ? {'Content-Type': 'application/json'} : {}),
      ...options.headers,
    },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(`Memberstack request failed (${response.status})`)
    error.status = response.status
    error.retryAfter = Number(response.headers.get('retry-after')) || 0
    throw error
  }
  return body?.data
}

async function getMember(email) {
  return requestMemberstack(`/members/${encodeURIComponent(email)}`)
}

async function createMember(row) {
  const metaData = {
    legacySource: 'subscriber-list-2026-11-23',
    legacySourceId: row.sourceId,
  }
  for (const [key, value] of Object.entries({
    legacyFirstName: row.firstName,
    legacyLastName: row.lastName,
    legacyCountry: row.country,
    legacyProfession: row.profession,
  })) {
    if (value) metaData[key] = value
  }

  const member = await requestMemberstack('/members', {
    method: 'POST',
    body: JSON.stringify({
      email: row.email,
      password: randomBytes(32).toString('base64url'),
      metaData,
    }),
  })
  if (typeof member?.id !== 'string' || !/^mem_[A-Za-z0-9_-]+$/.test(member.id)) {
    throw new Error('Memberstack did not return a valid member ID')
  }
  return member
}

async function ensureMember(row) {
  const existing = await getMember(row.email)
  if (existing?.id) return {member: existing, created: false}
  try {
    const member = await createMember(row)
    return {member, created: true}
  } catch (error) {
    if (error.status === 429) {
      await sleep(Math.max(error.retryAfter * 1000, 6500))
      const retried = await getMember(row.email)
      if (retried?.id) return {member: retried, created: false}
    }
    if (error.status === 400) {
      const raced = await getMember(row.email)
      if (raced?.id) return {member: raced, created: false}
    }
    throw error
  }
}

async function main() {
  if (!memberstackKey || !/^sk_(?!sb_)/.test(memberstackKey)) {
    throw new Error('A live Memberstack secret key is required')
  }
  if (!targetConfig) throw new Error('Target must be dev or production')

  const databaseUrl = target === 'dev'
    ? process.env.DATABASE_URL_UNPOOLED
    : process.env.IMPORT_DATABASE_URL
  if (target === 'dev' &&
      (process.env.NEON_BRANCH !== 'dev' || process.env.NEON_BRANCH_ID !== targetConfig.branchId)) {
    throw new Error('Refusing to import unless DATABASE_URL targets the verified dev branch')
  }
  if (!databaseUrl) {
    throw new Error(target === 'dev' ? 'DATABASE_URL_UNPOOLED is required' : 'IMPORT_DATABASE_URL is required for production')
  }
  if (new URL(databaseUrl).hostname !== targetConfig.branchHost) {
    throw new Error(`Database URL does not match the verified ${target} branch host`)
  }

  const rows = readWorkbook()
  const invalidEmailRows = rows.filter(row => !emailPattern.test(row.email))
  const importRows = rows.filter(row => emailPattern.test(row.email))
  const emailSet = new Set(importRows.map(row => row.email))
  if (rows.length !== 96 || emailSet.size !== importRows.length) {
    throw new Error('Unexpected row count or duplicate email in workbook')
  }
  if (rows.some(row => !row.sourceId || !row.startsOn || !row.endsOn)) {
    throw new Error('Workbook contains an incomplete source ID or subscription date')
  }

  const today = localToday()
  const subscriptionRows = importRows.filter(row => row.active && row.startsOn && row.startsOn <= today)
  const current = subscriptionRows.filter(row => row.endsOn >= today)
  const expired = subscriptionRows.filter(row => row.endsOn < today)
  const futureStart = importRows.filter(row => row.active && row.startsOn > today)
  let existing = 0
  let missing = 0
  for (const row of importRows) {
    if (await getMember(row.email)) existing += 1
    else missing += 1
    await sleep(125)
  }

  console.log(JSON.stringify({
    mode: apply ? 'apply' : 'dry-run',
    target,
    sourceRows: rows.length,
    invalidEmailRows: invalidEmailRows.map(row => row.sheetRow),
    existingMembers: existing,
    membersToCreate: missing,
    currentEntitlements: current.length,
    expiredSubscriptionsToRecord: expired.length,
    futureStartRows: futureStart.length,
    today,
  }))
  if (!apply) return

  const memberIds = new Map()
  let created = 0
  for (let index = 0; index < importRows.length; index += 1) {
    const result = await ensureMember(importRows[index])
    memberIds.set(importRows[index].email, result.member.id)
    if (result.created) created += 1
    if (result.created && index < importRows.length - 1) await sleep(6500)
  }

  const client = new Client({connectionString: databaseUrl})
  let entitlementRows = 0
  try {
    await client.connect()
    const {rows: tableCheck} = await client.query(
      'SELECT to_regclass($1) AS table_name',
      ['public.hdfc_entitlements']
    )
    if (!tableCheck[0]?.table_name) throw new Error('hdfc_entitlements table is missing on dev')

    await client.query('BEGIN')
    for (const row of subscriptionRows) {
      await client.query(
        `INSERT INTO hdfc_entitlements (memberstack_member_id, premium_until)
         VALUES ($1, $2)
         ON CONFLICT (memberstack_member_id) DO UPDATE
            SET premium_until = CASE
            WHEN hdfc_entitlements.premium_until = $3 THEN EXCLUDED.premium_until
            ELSE GREATEST(hdfc_entitlements.premium_until, EXCLUDED.premium_until)
             END,
             updated_at = now()`,
           [memberIds.get(row.email), endExclusive(row.endsOn), previousUtcEndExclusive(row.endsOn)]
      )
      entitlementRows += 1
    }
    await client.query('COMMIT')
  } catch (error) {
    try { await client.query('ROLLBACK') } catch {}
    throw error
  } finally {
    await client.end().catch(() => {})
  }

  const result = {
    result: 'complete',
    target,
    membersCreated: created,
    existingMembersReused: importRows.length - created,
    invalidEmailRows: invalidEmailRows.map(row => row.sheetRow),
    entitlementsUpserted: entitlementRows,
    expiredSubscriptionsRecorded: expired.length,
    futureStartRowsSkipped: futureStart.length,
  }
  if (created > 0) {
    result.newAccountPasswordAction = 'New accounts have random temporary passwords; members must use password reset.'
  }
  console.log(JSON.stringify(result))
}

main().catch(error => {
  console.error(error.message || 'Subscriber import failed')
  process.exitCode = 1
})
