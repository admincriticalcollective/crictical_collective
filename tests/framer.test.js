import assert from 'node:assert/strict'
import test from 'node:test'
import {addItemsWithRaceRecovery, artistToFramerItem, articleToFramerItem, curatorToFramerItem, FRAMER_FIELDS, photographerToFramerItem, resolveArticleArtistIds, resolveEnumCaseId, resolveSingleCollectionReference, retryFramerBusy} from '../lib/framer.js'

const article = {
  _id: 'article-example',
  slug: 'example',
  title: 'Example article',
}

test('articleToFramerItem omits missing numeric fields', () => {
  const item = articleToFramerItem(article)

  assert.equal('year' in item.fieldData, false)
  assert.equal('readingTime' in item.fieldData, false)
})

test('articleToFramerItem sends valid numeric values to Framer', () => {
  const item = articleToFramerItem({...article, year: '2024', readingTimeMins: 8})

  assert.deepEqual(item.fieldData.year, {type: 'number', value: 2024})
  assert.deepEqual(item.fieldData.readingTime, {type: 'number', value: 8})
})

test('articleToFramerItem omits non-numeric values', () => {
  const item = articleToFramerItem({...article, year: 'unknown', readingTimeMins: NaN})

  assert.equal('year' in item.fieldData, false)
  assert.equal('readingTime' in item.fieldData, false)
})

test('articleToFramerItem stores Framer Artist item IDs as multi-references', () => {
  const item = articleToFramerItem(article, undefined, undefined, ['framer-artist-1', 'framer-artist-2'])

  assert.deepEqual(item.fieldData.artists, {
    type: 'multiCollectionReference',
    value: ['framer-artist-1', 'framer-artist-2'],
  })
})

test('articleToFramerItem resolves the author profile reference to a Framer author item', () => {
  const item = articleToFramerItem({
    ...article,
    authorProfile: {_id: 'author-1'},
  }, undefined, undefined, [], new Map([['author-1', 'framer-author-1']]))

  assert.deepEqual(item.fieldData.authorProfile, {
    type: 'collectionReference',
    value: 'framer-author-1',
  })
})

test('artistToFramerItem maps Sanity Artist fields', () => {
  const item = artistToFramerItem({
    _id: 'artist-1',
    name: 'Artist One',
    slug: 'artist-one',
    image: 'https://cdn.example/image.jpg',
    bio: 'Biography',
    sourceArtistId: 'source-1',
  })

  assert.equal(item.slug, 'artist-one')
  assert.deepEqual(item.fieldData.sanityId, {type: 'string', value: 'artist-1'})
  assert.deepEqual(item.fieldData.image, {type: 'image', value: 'https://cdn.example/image.jpg'})
  assert.deepEqual(item.fieldData.bio, {type: 'formattedText', value: 'Biography'})
  assert.deepEqual(item.fieldData.sourceArtistId, {type: 'string', value: 'source-1'})
})

test('curatorToFramerItem maps fields and resolved profile references', () => {
  const item = curatorToFramerItem({
    _id: 'curator-1',
    name: 'Curator One',
    slug: 'curator-one',
    portrait: 'https://cdn.example/curator.jpg',
    bio: 'A short bio',
    authorProfile: {_id: 'author-1'},
    artistProfile: {_id: 'artist-1'},
    recommendation: 'include',
    reviewStatus: 'approved',
    curatedArticleCount: 6,
    writtenArticleCount: 2,
    sourceAuthorId: 'legacy-author-1',
    sourceArtistId: 'legacy-artist-1',
  }, undefined, undefined, new Map([['author-1', 'framer-author-1']]), new Map([['artist-1', 'framer-artist-1']]), {
    reviewStatus: [{id: 'approved-id', name: 'Approved'}],
  })

  assert.equal(item.slug, 'curator-one')
  assert.deepEqual(item.fieldData.portrait, {type: 'image', value: 'https://cdn.example/curator.jpg'})
  assert.deepEqual(item.fieldData.authorProfile, {type: 'collectionReference', value: 'framer-author-1'})
  assert.deepEqual(item.fieldData.artistProfile, {type: 'collectionReference', value: 'framer-artist-1'})
  assert.deepEqual(item.fieldData.curatedArticleCount, {type: 'number', value: 6})
  assert.deepEqual(item.fieldData.reviewStatus, {type: 'enum', value: 'approved-id'})
})

test('photographerToFramerItem requires and maps its profile article', () => {
  const photographer = {
    _id: 'photographer-1',
    name: 'Photographer One',
    slug: 'photographer-one',
    image: 'https://cdn.example/photographer.jpg',
    dates: '1900-1980',
    profileType: 'Photographer',
    profileArticle: {_id: 'article-profile'},
    sourceId: 'source-1',
    legacyProjectId: 'legacy-1',
  }
  const item = photographerToFramerItem(photographer, undefined, undefined, new Map([['article-profile', 'framer-article-1']]), {
    profileType: [{id: 'photographer-id', name: 'Photographer'}],
  })

  assert.deepEqual(item.fieldData.profileArticle, {type: 'collectionReference', value: 'framer-article-1'})
  assert.deepEqual(item.fieldData.image, {type: 'image', value: 'https://cdn.example/photographer.jpg'})
  assert.deepEqual(item.fieldData.profileType, {type: 'enum', value: 'photographer-id'})
  assert.deepEqual(item.fieldData.dates, {type: 'formattedText', value: '1900-1980'})
  assert.deepEqual(item.fieldData.legacyProjectId, {type: 'string', value: 'legacy-1'})
  assert.throws(() => photographerToFramerItem(photographer, undefined, undefined, new Map(), {
    profileType: [{id: 'photographer-id', name: 'Photographer'}],
  }), /profile article item is missing/)
})

test('resolveSingleCollectionReference allows an empty optional reference but rejects missing targets', () => {
  assert.equal(resolveSingleCollectionReference(null, new Map()), null)
  assert.throws(() => resolveSingleCollectionReference({_id: 'missing'}, new Map(), {label: 'author profile'}), /author profile item is missing/)
})

test('resolveEnumCaseId matches Framer case IDs or labels case-insensitively', () => {
  const cases = [{id: 'pending-id', name: 'Pending'}]
  assert.equal(resolveEnumCaseId(cases, 'pending', 'Review Status'), 'pending-id')
  assert.equal(resolveEnumCaseId(cases, 'pending-id', 'Review Status'), 'pending-id')
  assert.throws(() => resolveEnumCaseId([], 'pending', 'Review Status'), /has no case matching/)
})

test('resolveArticleArtistIds maps unique Sanity references to Framer IDs', () => {
  const artistIdMap = new Map([
    ['artist-1', 'framer-artist-1'],
    ['artist-2', 'framer-artist-2'],
  ])

  assert.deepEqual(resolveArticleArtistIds([
    {_id: 'artist-1'},
    {_id: 'artist-2'},
    {_id: 'artist-1'},
  ], artistIdMap), ['framer-artist-1', 'framer-artist-2'])
})

test('resolveArticleArtistIds rejects missing Artist records', () => {
  assert.throws(() => resolveArticleArtistIds([{_id: 'artist-missing'}], new Map()), /artist items are missing/)
})

test('addItemsWithRaceRecovery retries a duplicate slug as an update by Sanity ID', async () => {
  const fieldIds = Object.fromEntries(FRAMER_FIELDS.map(field => [field.id, field.id]))
  const writes = []
  const collection = {
    async addItems(items) {
      writes.push(items)
      if (writes.length === 1) throw new Error('Duplicate slug: example')
    },
    async getItems() {
      return [{
        id: 'created-by-webhook',
        fieldData: {sanityId: {value: article._id}},
      }]
    },
  }

  await addItemsWithRaceRecovery(collection, [articleToFramerItem(article)], fieldIds)

  assert.equal(writes.length, 2)
  assert.equal(writes[1][0].id, 'created-by-webhook')
})

test('addItemsWithRaceRecovery preserves unrelated duplicate slug failures', async () => {
  const fieldIds = Object.fromEntries(FRAMER_FIELDS.map(field => [field.id, field.id]))
  let attempts = 0
  const collection = {
    async addItems() {
      attempts++
      throw new Error('Duplicate slug: example')
    },
    async getItems() {
      return [{id: 'unrelated-item', fieldData: {sanityId: {value: 'different-article'}}}]
    },
  }

  await assert.rejects(
    addItemsWithRaceRecovery(collection, [articleToFramerItem(article)], fieldIds),
    /Duplicate slug: example/,
  )
  assert.equal(attempts, 1)
})

test('retryFramerBusy retries busy failures with bounded backoff', async () => {
  let attempts = 0
  const delays = []
  const result = await retryFramerBusy(async () => {
    attempts++
    if (attempts < 3) throw new Error('Framer is very busy right now')
    return 'synced'
  }, async delay => delays.push(delay))

  assert.equal(result, 'synced')
  assert.equal(attempts, 3)
  assert.deepEqual(delays, [250, 750])
})

test('retryFramerBusy does not retry other failures', async () => {
  let attempts = 0

  await assert.rejects(retryFramerBusy(async () => {
    attempts++
    throw new Error('invalid Framer API key')
  }, async () => {}), /invalid Framer API key/)

  assert.equal(attempts, 1)
})
