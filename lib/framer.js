import {connect} from 'framer-api'

export const FRAMER_FIELDS = [
  {id: 'sanityId', name: 'Sanity ID', type: 'string'},
  {id: 'title', name: 'Title', type: 'string'},
  {id: 'slug', name: 'Slug', type: 'string'},
  {id: 'kicker', name: 'Kicker', type: 'string'},
  {id: 'subtitle', name: 'Subtitle', type: 'string'},
  {id: 'articleType', name: 'Article Type', type: 'string'},
  {id: 'teaser', name: 'Teaser', type: 'string'},
  {id: 'accessTier', name: 'Access Tier', type: 'string'},
  {id: 'year', name: 'Year', type: 'number'},
  {id: 'readingTime', name: 'Reading Time', type: 'number'},
  {id: 'publishedAt', name: 'Published At', type: 'date'},
  {id: 'section', name: 'Section', type: 'string'},
  {id: 'sectionSlug', name: 'Section Slug', type: 'string'},
  {id: 'subsection', name: 'Subsection', type: 'string'},
  {id: 'authorName', name: 'Author Name', type: 'string'},
  {id: 'authorSlug', name: 'Author Slug', type: 'string'},
  {id: 'authorProfile', name: 'Author Profile', type: 'collectionReference'},
  {id: 'artists', name: 'Artist References', type: 'multiCollectionReference'},
  {id: 'tags', name: 'Tags', type: 'string'},
  {id: 'heroImage', name: 'Hero Image', type: 'image'},
  {id: 'seoTitle', name: 'SEO Title', type: 'string'},
  {id: 'seoDescription', name: 'SEO Description', type: 'string'},
  {id: 'status', name: 'Status', type: 'string'},
]

export const AUTHOR_FIELDS = [
  {id: 'sanityId', name: 'Sanity ID', type: 'string'},
  {id: 'name', name: 'Name', type: 'string'},
  {id: 'avatar', name: 'Avatar', type: 'image'},
  {id: 'bio', name: 'Bio', type: 'formattedText'},
]

export const ARTIST_FIELDS = [
  {id: 'sanityId', name: 'Sanity ID', type: 'string'},
  {id: 'name', name: 'Name', type: 'string'},
  {id: 'image', name: 'Image', type: 'image'},
  {id: 'bio', name: 'Bio', type: 'formattedText'},
  {id: 'sourceArtistId', name: 'Source Artist ID', type: 'string'},
]

export const CURATOR_FIELDS = [
  {id: 'sanityId', name: 'Sanity ID', type: 'string'},
  {id: 'name', name: 'Name', type: 'string'},
  {id: 'portrait', name: 'Potrait', type: 'image'},
  {id: 'bio', name: 'Bio', type: 'formattedText'},
  {id: 'authorProfile', name: 'Author Profile Reference', type: 'collectionReference'},
  {id: 'artistProfile', name: 'Artist Profile', type: 'collectionReference'},
  {id: 'recommendation', name: 'Recommendation', type: 'string'},
  {id: 'reviewStatus', name: 'Review Status', type: 'enum'},
  {id: 'curatedArticleCount', name: 'Curated Article Count', type: 'number'},
  {id: 'writtenArticleCount', name: 'Written Article Count', type: 'number'},
  {id: 'sourceAuthorId', name: 'Source Author ID', type: 'string'},
  {id: 'sourceArtistId', name: 'Source Artist ID', type: 'string'},
]

export const PHOTOGRAPHER_FIELDS = [
  {id: 'sanityId', name: 'Sanity ID', type: 'string'},
  {id: 'name', name: 'Name', type: 'string'},
  {id: 'image', name: 'Image', type: 'image'},
  {id: 'dates', name: 'Dates', type: 'formattedText'},
  {id: 'profileType', name: 'Profile Type', type: 'enum'},
  {id: 'profileArticle', name: 'Profile Article', type: 'collectionReference'},
  {id: 'sourceId', name: 'Source ID', type: 'string'},
  {id: 'legacyProjectId', name: 'Legacy Project ID', type: 'string'},
]

function value(type, value) {
  return {type, value}
}

function optionalNumberField(fieldId, input) {
  if (input === null || input === undefined || input === '') return {}
  const numericValue = Number(input)
  return Number.isFinite(numericValue) ? {[fieldId]: value('number', numericValue)} : {}
}

function readFieldValue(item, fieldId, fieldName) {
  const entry = item.fieldData?.[fieldId] ?? item.fieldData?.[fieldName]
  return entry && typeof entry === 'object' && 'value' in entry ? entry.value : entry
}

function readSanityId(item, fieldId) {
  return readFieldValue(item, fieldId, 'Sanity ID')
}

export async function addItemsWithRaceRecovery(collection, items, fieldIds) {
  try {
    return await collection.addItems(items)
  } catch (error) {
    if (!/duplicate slug/i.test(error?.message || '')) throw error

    const existingItems = await collection.getItems()
    const existingBySanityId = new Map(existingItems
      .map(item => [readSanityId(item, fieldIds.sanityId), item])
      .filter(([sanityId]) => sanityId))
    let recoveredRace = false
    const retryItems = items.map(item => {
      if (item.id) return item
      const sanityId = readSanityId(item, fieldIds.sanityId)
      const existingItem = existingBySanityId.get(sanityId)
      if (!existingItem) return item
      recoveredRace = true
      return {...item, id: existingItem.id}
    })

    if (!recoveredRace) throw error
    return collection.addItems(retryItems)
  }
}

const FRAMER_BUSY_RETRY_DELAYS_MS = [250, 750, 1750]

export function isFramerBusyError(error) {
  return /framer is very busy right now/i.test(error?.message || '')
}

export async function retryFramerBusy(operation, wait = (delay) => new Promise(resolve => setTimeout(resolve, delay))) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation()
    } catch (error) {
      if (!isFramerBusyError(error) || attempt >= FRAMER_BUSY_RETRY_DELAYS_MS.length) throw error
      await wait(FRAMER_BUSY_RETRY_DELAYS_MS[attempt])
    }
  }
}

async function getFieldIds(collection, expectedFields) {
  const existingFields = await collection.getFields()
  const ids = new Map(existingFields.map(field => [field.name, field.id]))
  const missing = expectedFields.filter(field => !ids.has(field.name)).map(field => field.name)
  if (missing.length) throw new Error(`Framer collection is missing fields: ${missing.join(', ')}`)
  return Object.fromEntries(expectedFields.map(field => [field.id, ids.get(field.name)]))
}

export function articleToFramerItem(article, fieldIds = Object.fromEntries(FRAMER_FIELDS.map(field => [field.id, field.id])), itemId, artistIds = [], authorIdMap = new Map()) {
  if (!article?._id || !article.slug || !article.title) return null

  const item = {
    slug: article.slug,
    draft: false,
    fieldData: {
      [fieldIds.sanityId]: value('string', article._id),
      [fieldIds.title]: value('string', article.title),
      [fieldIds.slug]: value('string', article.slug),
      [fieldIds.kicker]: value('string', article.kicker || article.section || ''),
      [fieldIds.subtitle]: value('string', article.subtitle || ''),
      [fieldIds.articleType]: value('string', article.articleType || ''),
      [fieldIds.teaser]: value('string', article.teaser || ''),
      [fieldIds.accessTier]: value('string', article.accessTier || 'free'),
      ...optionalNumberField(fieldIds.year, article.year),
      ...optionalNumberField(fieldIds.readingTime, article.readingTimeMins),
      [fieldIds.publishedAt]: value('date', article.publishedAt || null),
      [fieldIds.section]: value('string', article.section || ''),
      [fieldIds.sectionSlug]: value('string', article.sectionSlug || ''),
      [fieldIds.subsection]: value('string', article.subsection || ''),
      [fieldIds.authorName]: value('string', article.author || ''),
      [fieldIds.authorSlug]: value('string', article.authorSlug || ''),
      [fieldIds.authorProfile]: value('collectionReference', resolveSingleCollectionReference(article.authorProfile, authorIdMap, {label: 'author profile'})),
      [fieldIds.artists]: value('multiCollectionReference', artistIds),
      [fieldIds.tags]: value('string', (article.tags || []).filter(Boolean).join(', ')),
      [fieldIds.heroImage]: value('image', article.heroImage || ''),
      [fieldIds.seoTitle]: value('string', article.seoTitle || ''),
      [fieldIds.seoDescription]: value('string', article.seoDescription || ''),
      [fieldIds.status]: value('string', 'live'),
    },
  }
  if (itemId) item.id = itemId
  return item
}

async function withCollection(callback, collectionEnv = 'FRAMER_COLLECTION_ID') {
  if (!process.env.FRAMER_PROJECT_URL || !process.env.FRAMER_API_KEY || !process.env[collectionEnv]) {
    throw new Error(`Missing FRAMER_PROJECT_URL, FRAMER_API_KEY, or ${collectionEnv}`)
  }

  return retryFramerBusy(async () => {
    const framer = await connect(process.env.FRAMER_PROJECT_URL, process.env.FRAMER_API_KEY)
    try {
      const collection = await framer.getCollection(process.env[collectionEnv])
      if (!collection) throw new Error(`Framer collection not found: ${process.env[collectionEnv]}`)
      return await callback(collection)
    } finally {
      await framer.disconnect()
    }
  })
}

export function upsertFramerArticle(article) {
  return Promise.all([getFramerArtistIdMap(), getFramerAuthorIdMap()]).then(([artistIdMap, authorIdMap]) => withCollection(async (collection) => {
    const fieldIds = await getFieldIds(collection, FRAMER_FIELDS)
    const existingItems = await collection.getItems()
    const existingItem = existingItems.find((item) => readSanityId(item, fieldIds.sanityId) === article?._id)
    const artistIds = resolveArticleArtistIds(article?.artists, artistIdMap)
    const item = articleToFramerItem(article, fieldIds, existingItem?.id, artistIds, authorIdMap)
    if (!item) throw new Error(`Incomplete article: ${article?._id || 'unknown'}`)
    return addItemsWithRaceRecovery(collection, [item], fieldIds)
  }))
}

export function removeFramerArticle(sanityId) {
  return withCollection(async (collection) => {
    const fieldIds = await getFieldIds(collection, FRAMER_FIELDS)
    const existingItems = await collection.getItems()
    const item = existingItems.find((candidate) => readSanityId(candidate, fieldIds.sanityId) === sanityId)
    if (item) await collection.removeItems([item.id])
  })
}

export function configureFramerFields() {
  return withCollection(async (collection) => {
    const existingFields = await collection.getFields()
    const existingNames = new Set(existingFields.map(field => field.name))
    const referenceCollections = new Map([
      ['artists', 'FRAMER_ARTISTS_COLLECTION_ID'],
      ['authorProfile', 'FRAMER_AUTHORS_COLLECTION_ID'],
    ])
    for (const field of FRAMER_FIELDS.filter(candidate => referenceCollections.has(candidate.id))) {
      const collectionEnv = referenceCollections.get(field.id)
      const collectionId = process.env[collectionEnv]
      if (!collectionId) throw new Error(`Missing ${collectionEnv}`)
      const existingField = existingFields.find(candidate => candidate.name === field.name)
      if (existingField && (existingField.type !== field.type || existingField.collectionId !== collectionId)) {
        throw new Error(`Framer Article field "${field.name}" must reference collection ${collectionId}`)
      }
    }
    const fieldsToAdd = FRAMER_FIELDS
      .filter(field => !existingNames.has(field.name))
      .map(({id, ...field}) => {
        const collectionEnv = referenceCollections.get(id)
        return collectionEnv ? {...field, collectionId: process.env[collectionEnv]} : field
      })
    if (fieldsToAdd.length) await collection.addFields(fieldsToAdd)
  })
}

export function authorToFramerItem(author, fieldIds, itemId) {
  if (!author?._id || !author.slug || !author.name) return null
  const fieldData = {
    [fieldIds.sanityId]: value('string', author._id),
    [fieldIds.name]: value('string', author.name),
    [fieldIds.avatar]: value('image', author.avatar || ''),
    [fieldIds.bio]: value('formattedText', author.bio || ''),
  }
  const item = {slug: author.slug, draft: false, fieldData}
  if (itemId) item.id = itemId
  return item
}

export function upsertFramerAuthor(author) {
  return withCollection(async (collection) => {
    const fieldIds = await getFieldIds(collection, AUTHOR_FIELDS)
    const existingItems = await collection.getItems()
    const existingItem = existingItems.find(item => readSanityId(item, fieldIds.sanityId) === author?._id)
    const item = authorToFramerItem(author, fieldIds, existingItem?.id)
    if (!item) throw new Error(`Incomplete author: ${author?._id || 'unknown'}`)
    return addItemsWithRaceRecovery(collection, [item], fieldIds)
  }, 'FRAMER_AUTHORS_COLLECTION_ID')
}

export function removeFramerAuthor(sanityId) {
  return withCollection(async (collection) => {
    const fieldIds = await getFieldIds(collection, AUTHOR_FIELDS)
    const existingItems = await collection.getItems()
    const item = existingItems.find(candidate => readSanityId(candidate, fieldIds.sanityId) === sanityId)
    if (item) await collection.removeItems([item.id])
  }, 'FRAMER_AUTHORS_COLLECTION_ID')
}

export function artistToFramerItem(artist, fieldIds = Object.fromEntries(ARTIST_FIELDS.map(field => [field.id, field.id])), itemId) {
  if (!artist?._id || !artist.slug || !artist.name) return null
  const fieldData = {
    [fieldIds.sanityId]: value('string', artist._id),
    [fieldIds.name]: value('string', artist.name),
    [fieldIds.image]: value('image', artist.image || ''),
    [fieldIds.bio]: value('formattedText', artist.bio || ''),
    [fieldIds.sourceArtistId]: value('string', artist.sourceArtistId || ''),
  }
  const item = {slug: artist.slug, draft: false, fieldData}
  if (itemId) item.id = itemId
  return item
}

export function upsertFramerArtist(artist) {
  return withCollection(async (collection) => {
    const fieldIds = await getFieldIds(collection, ARTIST_FIELDS)
    const existingItems = await collection.getItems()
    const existingItem = existingItems.find(item => readSanityId(item, fieldIds.sanityId) === artist?._id)
    const item = artistToFramerItem(artist, fieldIds, existingItem?.id)
    if (!item) throw new Error(`Incomplete artist: ${artist?._id || 'unknown'}`)
    return addItemsWithRaceRecovery(collection, [item], fieldIds)
  }, 'FRAMER_ARTISTS_COLLECTION_ID')
}

export function removeFramerArtist(sanityId) {
  return withCollection(async (collection) => {
    const fieldIds = await getFieldIds(collection, ARTIST_FIELDS)
    const existingItems = await collection.getItems()
    const item = existingItems.find(candidate => readSanityId(candidate, fieldIds.sanityId) === sanityId)
    if (item) await collection.removeItems([item.id])
  }, 'FRAMER_ARTISTS_COLLECTION_ID')
}

export function resolveSingleCollectionReference(reference, itemIdMap, {required = false, label = 'reference'} = {}) {
  const sanityId = reference?._id
  if (!sanityId) {
    if (required) throw new Error(`Missing required ${label}`)
    return null
  }
  const itemId = itemIdMap.get(sanityId)
  if (!itemId) throw new Error(`Framer ${label} item is missing for Sanity ID: ${sanityId}`)
  return itemId
}

export function resolveEnumCaseId(cases, input, label) {
  const normalizedInput = String(input || '').trim().toLowerCase()
  const enumCase = cases?.find(candidate =>
    String(candidate.id).toLowerCase() === normalizedInput || String(candidate.name).trim().toLowerCase() === normalizedInput
  )
  if (!enumCase) throw new Error(`Framer ${label} enum has no case matching "${input}"`)
  return enumCase.id
}

export function curatorToFramerItem(curator, fieldIds = Object.fromEntries(CURATOR_FIELDS.map(field => [field.id, field.id])), itemId, authorIdMap = new Map(), artistIdMap = new Map(), enumCases = {}) {
  if (!curator?._id || !curator.slug || !curator.name) return null
  const fieldData = {
    [fieldIds.sanityId]: value('string', curator._id),
    [fieldIds.name]: value('string', curator.name),
    [fieldIds.portrait]: value('image', curator.portrait || ''),
    [fieldIds.bio]: value('formattedText', curator.bio || ''),
    [fieldIds.authorProfile]: value('collectionReference', resolveSingleCollectionReference(curator.authorProfile, authorIdMap, {label: 'author profile'})),
    [fieldIds.artistProfile]: value('collectionReference', resolveSingleCollectionReference(curator.artistProfile, artistIdMap, {label: 'artist profile'})),
    [fieldIds.recommendation]: value('string', curator.recommendation || ''),
    [fieldIds.reviewStatus]: value('enum', resolveEnumCaseId(enumCases.reviewStatus, curator.reviewStatus || 'pending', 'Review Status')),
    ...optionalNumberField(fieldIds.curatedArticleCount, curator.curatedArticleCount),
    ...optionalNumberField(fieldIds.writtenArticleCount, curator.writtenArticleCount),
    [fieldIds.sourceAuthorId]: value('string', curator.sourceAuthorId || ''),
    [fieldIds.sourceArtistId]: value('string', curator.sourceArtistId || ''),
  }
  const item = {slug: curator.slug, draft: false, fieldData}
  if (itemId) item.id = itemId
  return item
}

export async function upsertFramerCurator(curator) {
  const [authorIdMap, artistIdMap, enumCases] = await Promise.all([
    getFramerAuthorIdMap(),
    getFramerArtistIdMap(),
    getFramerEnumCases('FRAMER_CURATORS_COLLECTION_ID', [CURATOR_FIELDS.find(field => field.id === 'reviewStatus')]),
  ])
  return withCollection(async (collection) => {
    const fieldIds = await getFieldIds(collection, CURATOR_FIELDS)
    const existingItems = await collection.getItems()
    const existingItem = existingItems.find(item => readSanityId(item, fieldIds.sanityId) === curator?._id)
    const item = curatorToFramerItem(curator, fieldIds, existingItem?.id, authorIdMap, artistIdMap, enumCases)
    if (!item) throw new Error(`Incomplete curator: ${curator?._id || 'unknown'}`)
    return addItemsWithRaceRecovery(collection, [item], fieldIds)
  }, 'FRAMER_CURATORS_COLLECTION_ID')
}

export function removeFramerCurator(sanityId) {
  return removeFramerCollectionItem(sanityId, CURATOR_FIELDS, 'FRAMER_CURATORS_COLLECTION_ID')
}

export function photographerToFramerItem(photographer, fieldIds = Object.fromEntries(PHOTOGRAPHER_FIELDS.map(field => [field.id, field.id])), itemId, articleIdMap = new Map(), enumCases = {}) {
  if (!photographer?._id || !photographer.slug || !photographer.name) return null
  const fieldData = {
    [fieldIds.sanityId]: value('string', photographer._id),
    [fieldIds.name]: value('string', photographer.name),
    [fieldIds.image]: value('image', photographer.image || ''),
    [fieldIds.dates]: value('formattedText', photographer.dates || ''),
    [fieldIds.profileType]: value('enum', resolveEnumCaseId(enumCases.profileType, photographer.profileType, 'Profile Type')),
    [fieldIds.profileArticle]: value('collectionReference', resolveSingleCollectionReference(photographer.profileArticle, articleIdMap, {required: true, label: 'profile article'})),
    [fieldIds.sourceId]: value('string', photographer.sourceId || ''),
    [fieldIds.legacyProjectId]: value('string', photographer.legacyProjectId || ''),
  }
  const item = {slug: photographer.slug, draft: false, fieldData}
  if (itemId) item.id = itemId
  return item
}

export async function upsertFramerPhotographer(photographer) {
  const [articleIdMap, enumCases] = await Promise.all([
    getFramerArticleIdMap(),
    getFramerEnumCases('FRAMER_PHOTOGRAPHERS_COLLECTION_ID', [PHOTOGRAPHER_FIELDS.find(field => field.id === 'profileType')]),
  ])
  return withCollection(async (collection) => {
    const fieldIds = await getFieldIds(collection, PHOTOGRAPHER_FIELDS)
    const existingItems = await collection.getItems()
    const existingItem = existingItems.find(item => readSanityId(item, fieldIds.sanityId) === photographer?._id)
    const item = photographerToFramerItem(photographer, fieldIds, existingItem?.id, articleIdMap, enumCases)
    if (!item) throw new Error(`Incomplete photographer: ${photographer?._id || 'unknown'}`)
    return addItemsWithRaceRecovery(collection, [item], fieldIds)
  }, 'FRAMER_PHOTOGRAPHERS_COLLECTION_ID')
}

export function removeFramerPhotographer(sanityId) {
  return removeFramerCollectionItem(sanityId, PHOTOGRAPHER_FIELDS, 'FRAMER_PHOTOGRAPHERS_COLLECTION_ID')
}

async function removeFramerCollectionItem(sanityId, fieldSpecs, collectionEnv) {
  return withCollection(async (collection) => {
    const fieldIds = await getFieldIds(collection, fieldSpecs)
    const existingItems = await collection.getItems()
    const item = existingItems.find(candidate => readSanityId(candidate, fieldIds.sanityId) === sanityId)
    if (item) await collection.removeItems([item.id])
  }, collectionEnv)
}

export function resolveArticleArtistIds(artists, artistIdMap, {allowMissing = false} = {}) {
  const sanityIds = [...new Set((artists || []).map(artist => artist?._id).filter(Boolean))]
  const missingIds = sanityIds.filter(sanityId => !artistIdMap.has(sanityId))
  if (missingIds.length && !allowMissing) {
    throw new Error(`Framer artist items are missing for Sanity IDs: ${missingIds.join(', ')}`)
  }
  return sanityIds.filter(sanityId => artistIdMap.has(sanityId)).map(sanityId => artistIdMap.get(sanityId))
}

async function getFramerItemIdMap(collectionEnv, fieldSpecs) {
  return withCollection(async (collection) => {
    const [fieldIds, items] = await Promise.all([
      getFieldIds(collection, [fieldSpecs[0]]),
      collection.getItems(),
    ])
    return new Map(items
      .map(item => [readSanityId(item, fieldIds.sanityId), item.id])
      .filter(([sanityId, itemId]) => sanityId && itemId))
  }, collectionEnv)
}

async function getFramerEnumCases(collectionEnv, fieldSpecs) {
  return withCollection(async (collection) => {
    const fields = await collection.getFields()
    return Object.fromEntries(fieldSpecs.map(fieldSpec => {
      const field = fields.find(candidate => candidate.name === fieldSpec.name)
      if (!field || field.type !== 'enum') throw new Error(`Framer field "${fieldSpec.name}" must be an enum`)
      return [fieldSpec.id, field.cases]
    }))
  }, collectionEnv)
}

function getFramerArtistIdMap() {
  return getFramerItemIdMap('FRAMER_ARTISTS_COLLECTION_ID', ARTIST_FIELDS)
}

function getFramerAuthorIdMap() {
  return getFramerItemIdMap('FRAMER_AUTHORS_COLLECTION_ID', AUTHOR_FIELDS)
}

function getFramerArticleIdMap() {
  return getFramerItemIdMap('FRAMER_COLLECTION_ID', FRAMER_FIELDS)
}

export async function publishFramerProject() {
  if (!process.env.FRAMER_PROJECT_URL || !process.env.FRAMER_API_KEY) {
    throw new Error('Missing FRAMER_PROJECT_URL or FRAMER_API_KEY')
  }

  const framer = await connect(process.env.FRAMER_PROJECT_URL, process.env.FRAMER_API_KEY)
  try {
    const result = await framer.publish()
    const deployedHostnames = await framer.deploy(result.deployment.id)
    return {
      deployment: result.deployment,
      publishedHostnames: result.hostnames,
      deployedHostnames,
    }
  } finally {
    await framer.disconnect()
  }
}

export function planCollectionSync(documents, existingItems, fieldIds, toItem) {
  const sourceIds = new Set(documents.map((document) => document._id).filter(Boolean))
  const existingBySanityId = new Map()
  const staleItemIds = []
  const staleItemIdSet = new Set()
  const legacyBySlug = new Map()

  function markStale(item) {
    if (item.id && !staleItemIdSet.has(item.id)) {
      staleItemIdSet.add(item.id)
      staleItemIds.push(item.id)
    }
  }

  for (const item of existingItems) {
    const sanityId = readSanityId(item, fieldIds.sanityId)
    if (sanityId) {
      if (!sourceIds.has(sanityId) || existingBySanityId.has(sanityId)) markStale(item)
      else existingBySanityId.set(sanityId, item)
      continue
    }
    if (item.slug) {
      if (!legacyBySlug.has(item.slug)) legacyBySlug.set(item.slug, [])
      legacyBySlug.get(item.slug).push(item)
    }
  }

  const items = []
  let skipped = 0
  for (const document of documents) {
    let existingItem = existingBySanityId.get(document._id)
    const legacyMatches = legacyBySlug.get(document.slug) || []
    if (existingItem) {
      const titleFieldName = fieldIds.title ? 'Title' : 'Name'
      const conflictingLegacy = legacyMatches.find((item) =>
        readFieldValue(item, fieldIds.title || fieldIds.name, titleFieldName) !== (document.title || document.name)
      )
      if (conflictingLegacy) {
        throw new Error(`Framer slug conflict for ${document.slug}: existing item ${conflictingLegacy.id} has different content`)
      }
      legacyMatches.forEach(markStale)
    } else if (legacyMatches.length) {
      const titleFieldName = fieldIds.title ? 'Title' : 'Name'
      const matchingLegacy = legacyMatches.find((item) =>
        readFieldValue(item, fieldIds.title || fieldIds.name, titleFieldName) === (document.title || document.name)
      )
      if (!matchingLegacy) {
        throw new Error(`Framer slug conflict for ${document.slug}: existing item ${legacyMatches[0].id} has no matching Sanity ID or title`)
      }
      existingItem = matchingLegacy
      legacyMatches.filter((item) => item !== matchingLegacy).forEach(markStale)
    }

    const item = toItem(document, fieldIds, existingItem?.id)
    if (item) items.push(item)
    else skipped++
  }

  return {items, staleItemIds, skipped}
}

function assertUnmanagedCollection(collection) {
  if (collection.managedBy !== 'user') {
    throw new Error(`Collection is managed by ${collection.managedBy}; full sync requires an unmanaged collection`)
  }
}

async function syncUnmanagedCollection(collectionEnv, fieldSpecs, documents, toItem, {dryRun, batchSize, sessionSize, pruneStale}) {
  const {fieldIds, plan} = await withCollection(async (collection) => {
    assertUnmanagedCollection(collection)
    const fieldIds = await getFieldIds(collection, fieldSpecs)
    const existingItems = await collection.getItems()
    const plan = planCollectionSync(documents, existingItems, fieldIds, toItem)
    return {fieldIds, plan}
  }, collectionEnv)

  const summary = {
    fetched: documents.length,
    upserted: plan.items.length,
    skipped: plan.skipped,
    staleDetected: plan.staleItemIds.length,
    staleRemoved: pruneStale ? plan.staleItemIds.length : 0,
  }
  if (dryRun) return summary

  const staleItemIds = pruneStale ? plan.staleItemIds : []
  for (let index = 0; index < staleItemIds.length; index += batchSize) {
    const staleIds = staleItemIds.slice(index, index + batchSize)
    await withCollection(async (collection) => {
      assertUnmanagedCollection(collection)
      await collection.removeItems(staleIds)
    }, collectionEnv)
  }

  for (let sessionStart = 0; sessionStart < plan.items.length; sessionStart += sessionSize) {
    const sessionEnd = Math.min(sessionStart + sessionSize, plan.items.length)
    await withCollection(async (collection) => {
      assertUnmanagedCollection(collection)
      const currentFieldIds = await getFieldIds(collection, fieldSpecs)
      if (JSON.stringify(currentFieldIds) !== JSON.stringify(fieldIds)) {
        throw new Error('Framer collection fields changed during full sync; rerun after fields stabilize')
      }

      for (let index = sessionStart; index < sessionEnd; index += batchSize) {
        await addItemsWithRaceRecovery(
          collection,
          plan.items.slice(index, Math.min(index + batchSize, sessionEnd)),
          currentFieldIds,
        )
        console.log(`  Framer ${collection.name}: ${Math.min(index + batchSize, plan.items.length)}/${plan.items.length}`)
      }
    }, collectionEnv)
  }

  const missingIds = await withCollection(async (collection) => {
    assertUnmanagedCollection(collection)
    const finalItems = await collection.getItems()
    const finalIds = new Set(finalItems.map((item) => readSanityId(item, fieldIds.sanityId)).filter(Boolean))
    return documents.filter((document) => document._id && !finalIds.has(document._id)).map((document) => document._id)
  }, collectionEnv)
  summary.verified = summary.upserted - missingIds.length
  if (missingIds.length) {
    const collectionLabel = fieldSpecs === FRAMER_FIELDS ? 'article'
      : fieldSpecs === ARTIST_FIELDS ? 'artist'
        : fieldSpecs === CURATOR_FIELDS ? 'curator'
          : fieldSpecs === PHOTOGRAPHER_FIELDS ? 'photographer' : 'author'
    throw new Error(
      `Framer full sync wrote ${summary.verified}/${summary.upserted} ${collectionLabel} item(s); missing ${missingIds.length} Sanity ID(s), e.g. ${missingIds.slice(0, 5).join(', ')}`
    )
  }

  return summary
}

export async function fullSyncFramer({articles, authors, artists, curators, photographers, dryRun = false, batchSize = 25, sessionSize = 100, pruneStale = true}) {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error('batchSize must be a positive integer')
  }
  if (!Number.isInteger(sessionSize) || sessionSize < batchSize) {
    throw new Error('sessionSize must be an integer greater than or equal to batchSize')
  }

  const result = {}
  if (artists !== undefined) {
    result.artists = await syncUnmanagedCollection(
      'FRAMER_ARTISTS_COLLECTION_ID', ARTIST_FIELDS, artists, artistToFramerItem,
      {dryRun, batchSize, sessionSize, pruneStale},
    )
  }
  if (authors !== undefined) {
    result.authors = await syncUnmanagedCollection(
      'FRAMER_AUTHORS_COLLECTION_ID', AUTHOR_FIELDS, authors, authorToFramerItem,
      {dryRun, batchSize, sessionSize, pruneStale},
    )
  }
  if (articles !== undefined) {
    const artistIdMap = await getFramerArtistIdMap()
    const authorIdMap = await getFramerAuthorIdMap()
    const toArticleItem = (article, fieldIds, itemId) => articleToFramerItem(
      article,
      fieldIds,
      itemId,
      resolveArticleArtistIds(article.artists, artistIdMap, {allowMissing: dryRun}),
      authorIdMap,
    )
    result.articles = await syncUnmanagedCollection(
      'FRAMER_COLLECTION_ID', FRAMER_FIELDS, articles, toArticleItem,
      {dryRun, batchSize, sessionSize, pruneStale},
    )
  }
  if (curators !== undefined) {
    const [authorIdMap, artistIdMap, enumCases] = await Promise.all([
      getFramerAuthorIdMap(),
      getFramerArtistIdMap(),
      getFramerEnumCases('FRAMER_CURATORS_COLLECTION_ID', [CURATOR_FIELDS.find(field => field.id === 'reviewStatus')]),
    ])
    const toCuratorItem = (curator, fieldIds, itemId) => curatorToFramerItem(curator, fieldIds, itemId, authorIdMap, artistIdMap, enumCases)
    result.curators = await syncUnmanagedCollection(
      'FRAMER_CURATORS_COLLECTION_ID', CURATOR_FIELDS, curators, toCuratorItem,
      {dryRun, batchSize, sessionSize, pruneStale},
    )
  }
  if (photographers !== undefined) {
    const [articleIdMap, enumCases] = await Promise.all([
      getFramerArticleIdMap(),
      getFramerEnumCases('FRAMER_PHOTOGRAPHERS_COLLECTION_ID', [PHOTOGRAPHER_FIELDS.find(field => field.id === 'profileType')]),
    ])
    const toPhotographerItem = (photographer, fieldIds, itemId) => photographerToFramerItem(photographer, fieldIds, itemId, articleIdMap, enumCases)
    result.photographers = await syncUnmanagedCollection(
      'FRAMER_PHOTOGRAPHERS_COLLECTION_ID', PHOTOGRAPHER_FIELDS, photographers, toPhotographerItem,
      {dryRun, batchSize, sessionSize, pruneStale},
    )
  }
  return result
}