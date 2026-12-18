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
import hashlib, ipaddress, json, openpyxl, re, sys, unicodedata
book = openpyxl.load_workbook(sys.argv[1], read_only=True, data_only=True)
if 'Institutions' not in book.sheetnames or 'All blocks' not in book.sheetnames:
    raise SystemExit('Workbook does not contain required sheets')
def read_rows(sheet_name):
    sheet = book[sheet_name]
    headers = [cell.value for cell in next(sheet.iter_rows(min_row=1, max_row=1))]
    rows = []
    for row_number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        if any(value not in (None, '') for value in row):
            rows.append((row_number, dict(zip(headers, row))))
    return rows
institution_rows = read_rows('Institutions')
block_rows = read_rows('All blocks')
required_institutions = ['Institution', 'Name for Sanity (fill in)', 'Subscription ends (fill in)']
required_blocks = ['Institution (batch)', 'First address', 'Last address', 'Addresses', 'CIDR']
if not institution_rows or any(k not in institution_rows[0][1] for k in required_institutions):
    raise SystemExit('Institution sheet is missing required columns')
if not block_rows or any(k not in block_rows[0][1] for k in required_blocks):
    raise SystemExit('All blocks sheet is missing required columns')
def normalize_name(value):
    return ' '.join(str(value or '').split()).casefold()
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
for row_number, row in institution_rows:
    name = ' '.join(str(row.get('Institution') or '').split())
    key = normalize_name(name)
    if not name or not key:
        raise SystemExit('Institution row has a missing name')
    candidate = slug_id(name)
    if candidate in institutions and institutions[candidate]['key'] != key:
        suffix = hashlib.sha1(key.encode('utf8')).hexdigest()[:10]
        candidate = candidate[:69].rstrip('-') + '-' + suffix
    institutions.setdefault(candidate, {'id': candidate, 'name': name, 'key': key})
by_name = {value['key']: value for value in institutions.values()}
ranges = []
summary = {
    'institutionRows': len(institution_rows),
    'uniqueInstitutions': len(institutions),
    'sourceBlockRows': len(block_rows),
    'unlabelledRowsSkipped': 0,
    'unmatchedLabelsSkipped': 0,
    'invalidEndpointRowsSkipped': 0,
    'addressCountMismatchRowsSkipped': 0,
    'nonGlobalRowsSkipped': 0,
    'reconstructedFromEndpoints': 0,
    'strictCidrRows': 0,
    'missingSanityNames': sum(not row.get('Name for Sanity (fill in)') for _, row in institution_rows),
    'missingContractEnds': sum(not row.get('Subscription ends (fill in)') for _, row in institution_rows),
}
seen = set()
for row_number, row in block_rows:
    owner_key = normalize_name(row.get('Institution (batch)'))
    if not owner_key:
        summary['unlabelledRowsSkipped'] += 1
        continue
    institution = by_name.get(owner_key)
    if not institution:
        summary['unmatchedLabelsSkipped'] += 1
        continue
    try:
        first = ipaddress.ip_address(str(row.get('First address') or '').strip())
        last = ipaddress.ip_address(str(row.get('Last address') or '').strip())
        if first.version != last.version or int(first) > int(last):
            raise ValueError('invalid endpoint pair')
    except ValueError:
        summary['invalidEndpointRowsSkipped'] += 1
        continue
    try:
        advertised_count = int(row.get('Addresses'))
    except (TypeError, ValueError):
        summary['addressCountMismatchRowsSkipped'] += 1
        continue
    if int(last) - int(first) + 1 != advertised_count:
        summary['addressCountMismatchRowsSkipped'] += 1
        continue
    raw_cidr = str(row.get('CIDR') or '').strip()
    try:
        parsed = ipaddress.ip_network(raw_cidr, strict=True)
        summary['strictCidrRows'] += 1
        if parsed.network_address != first or parsed.broadcast_address != last:
            summary['addressCountMismatchRowsSkipped'] += 1
            continue
    except ValueError:
        summary['reconstructedFromEndpoints'] += 1
    subnets = list(ipaddress.summarize_address_range(first, last))
    if any(not subnet.is_global for subnet in subnets):
        summary['nonGlobalRowsSkipped'] += 1
        continue
    for subnet in subnets:
        key = (institution['id'], str(subnet))
        if key in seen:
            continue
        seen.add(key)
        ranges.append({
            'institutionId': institution['id'],
            'cidr': str(subnet),
            'label': f'Workbook import 2026-12-01 row {row_number}',
        })
summary['exactCidrsToInsert'] = len(ranges)
print(json.dumps({'institutions': list(institutions.values()), 'ranges': ranges, 'summary': summary}))
`

function readWorkbook() {
  if (!existsSync(workbookPath)) throw new Error('Institution workbook was not found')
  const result = spawnSync('py', ['-c', workbookReader, workbookPath], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error('Could not validate institution workbook')
  return JSON.parse(result.stdout)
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

  const {institutions, ranges, summary} = readWorkbook()
  console.log(JSON.stringify({mode: apply ? 'apply' : 'dry-run', target, ...summary}))
  if (!apply) return

  const client = new Client({connectionString: databaseUrl})
  let institutionsInserted = 0
  let rangesInserted = 0
  try {
    await client.connect()
    const tableCheck = await client.query(
      "SELECT to_regclass('public.institutions') AS institutions, to_regclass('public.institution_ip_ranges') AS ranges"
    )
    if (!tableCheck.rows[0]?.institutions || !tableCheck.rows[0]?.ranges) {
      throw new Error(`Institution tables are missing on ${target}`)
    }

    await client.query('BEGIN')
    for (const institution of institutions) {
      const result = await client.query(
        `INSERT INTO institutions (id, name, status)
         VALUES ($1, $2, 'inactive')
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, updated_at = now()`,
        [institution.id, institution.name]
      )
      institutionsInserted += result.rowCount
    }

    const chunkSize = 500
    for (let offset = 0; offset < ranges.length; offset += chunkSize) {
      const chunk = ranges.slice(offset, offset + chunkSize)
      const values = []
      const placeholders = chunk.map((item, index) => {
        const base = index * 4
        values.push(item.institutionId, item.cidr, item.label, false)
        return `($${base + 1}, $${base + 2}::cidr, $${base + 3}, $${base + 4})`
      })
      const result = await client.query(
        `INSERT INTO institution_ip_ranges (institution_id, cidr, label, enabled)
         VALUES ${placeholders.join(',')}
         ON CONFLICT (institution_id, cidr) DO NOTHING`,
        values
      )
      rangesInserted += result.rowCount
    }
    await client.query('COMMIT')
  } catch (error) {
    try { await client.query('ROLLBACK') } catch {}
    throw error
  } finally {
    await client.end().catch(() => {})
  }

  console.log(JSON.stringify({result: 'complete', target, institutionsInserted, rangesInserted, status: 'inactive', rangesEnabled: false}))
}

main().catch(error => {
  console.error(error.message || 'Institution import failed')
  process.exitCode = 1
})
