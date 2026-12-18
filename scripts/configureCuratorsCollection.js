import dotenv from 'dotenv'
import {connect} from 'framer-api'
import {CURATOR_FIELDS} from '../lib/framer.js'
import {existsSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const projectDirectory = resolve(scriptDirectory, '..')
const configuredEnvFile = process.env.SYNC_ENV_FILE
if (configuredEnvFile) dotenv.config({path: resolve(projectDirectory, configuredEnvFile)})
const localEnv = resolve(scriptDirectory, '../.env')
const parentEnv = resolve(scriptDirectory, '../../.env')
dotenv.config({path: existsSync(localEnv) ? localEnv : parentEnv})

const collectionEnv = 'FRAMER_CURATORS_COLLECTION_ID'
const references = {
  authorProfile: process.env.FRAMER_AUTHORS_COLLECTION_ID,
  artistProfile: process.env.FRAMER_ARTISTS_COLLECTION_ID,
}
if (!process.env.FRAMER_PROJECT_URL || !process.env.FRAMER_API_KEY || !process.env[collectionEnv]) {
  throw new Error(`Set FRAMER_PROJECT_URL, FRAMER_API_KEY, and ${collectionEnv}`)
}
if (Object.values(references).some(value => !value)) {
  throw new Error('Set FRAMER_AUTHORS_COLLECTION_ID and FRAMER_ARTISTS_COLLECTION_ID')
}

const framer = await connect(process.env.FRAMER_PROJECT_URL, process.env.FRAMER_API_KEY)
try {
  const collection = await framer.getCollection(process.env[collectionEnv])
  if (!collection) throw new Error(`Framer collection not found: ${process.env[collectionEnv]}`)
  if (collection.managedBy !== 'user') throw new Error(`Collection is managed by ${collection.managedBy}; use an unmanaged collection`)
  const existingFields = await collection.getFields()
  const existingByName = new Map(existingFields.map(field => [field.name, field]))
  const fieldsToAdd = CURATOR_FIELDS
    .filter(field => !existingByName.has(field.name))
    .map(({id, ...field}) => field.type === 'collectionReference'
      ? {...field, collectionId: references[id]}
      : field)
  for (const field of CURATOR_FIELDS.filter(field => field.type === 'collectionReference')) {
    const existing = existingByName.get(field.name)
    if (existing && (existing.type !== field.type || existing.collectionId !== references[field.id])) {
      throw new Error(`Framer field "${field.name}" must reference collection ${references[field.id]}`)
    }
  }
  if (fieldsToAdd.length) await collection.addFields(fieldsToAdd)
  console.log(`Configured ${collection.name}; added ${fieldsToAdd.length} field(s)`)
} finally {
  await framer.disconnect()
}