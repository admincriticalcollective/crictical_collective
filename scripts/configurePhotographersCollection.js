import dotenv from 'dotenv'
import {connect} from 'framer-api'
import {PHOTOGRAPHER_FIELDS} from '../lib/framer.js'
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

const collectionEnv = 'FRAMER_PHOTOGRAPHERS_COLLECTION_ID'
const profileArticleCollectionId = process.env.FRAMER_COLLECTION_ID
if (!process.env.FRAMER_PROJECT_URL || !process.env.FRAMER_API_KEY || !process.env[collectionEnv]) {
  throw new Error(`Set FRAMER_PROJECT_URL, FRAMER_API_KEY, and ${collectionEnv}`)
}
if (!profileArticleCollectionId) throw new Error('Set FRAMER_COLLECTION_ID')

const framer = await connect(process.env.FRAMER_PROJECT_URL, process.env.FRAMER_API_KEY)
try {
  const collection = await framer.getCollection(process.env[collectionEnv])
  if (!collection) throw new Error(`Framer collection not found: ${process.env[collectionEnv]}`)
  if (collection.managedBy !== 'user') throw new Error(`Collection is managed by ${collection.managedBy}; use an unmanaged collection`)
  const existingFields = await collection.getFields()
  const existingProfileArticle = existingFields.find(field => field.name === 'Profile Article')
  if (existingProfileArticle && (existingProfileArticle.type !== 'collectionReference' || existingProfileArticle.collectionId !== profileArticleCollectionId)) {
    throw new Error(`Framer field "Profile Article" must reference collection ${profileArticleCollectionId}`)
  }
  const existingNames = new Set(existingFields.map(field => field.name))
  const fieldsToAdd = PHOTOGRAPHER_FIELDS
    .filter(field => !existingNames.has(field.name))
    .map(({id, ...field}) => field.type === 'collectionReference'
      ? {...field, collectionId: profileArticleCollectionId}
      : field)
  if (fieldsToAdd.length) await collection.addFields(fieldsToAdd)
  console.log(`Configured ${collection.name}; added ${fieldsToAdd.length} field(s)`)
} finally {
  await framer.disconnect()
}